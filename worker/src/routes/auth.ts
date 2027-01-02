import { Hono } from 'hono';
import { requireAuth, signToken } from '../auth';
import { AppError } from '../errors';
import * as userModel from '../models/userModel';
import { parsePositiveInt, validateInvitePayload } from '../validation';
import type { AppEnv, WorkerBindings } from '../types';

const router = new Hono<AppEnv>();

function getAllowedClientOrigins(env: WorkerBindings): string[] {
  const raw = env.CLIENT_URL || 'http://localhost:5173';
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function getClientUrl(env: WorkerBindings): string {
  const origins = getAllowedClientOrigins(env);
  return origins[0] || 'http://localhost:5173';
}

function isAllowedWebOrigin(env: WorkerBindings, origin: string): boolean {
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedClientOrigins(env).includes(normalized);
}

function getMobileScheme(env: WorkerBindings): string {
  return env.MOBILE_SCHEME || 'expensetracker://auth';
}

function isAllowedMobileRedirect(env: WorkerBindings, uri?: string): boolean {
  if (typeof uri !== 'string') {
    return false;
  }
  const trimmed = uri.trim();
  const configured = getMobileScheme(env);
  return (
    trimmed.startsWith('expensetracker://') ||
    trimmed.startsWith('exp://') ||
    trimmed.startsWith('exps://') ||
    Boolean(configured && trimmed.startsWith(configured))
  );
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function escapeHtmlAttribute(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function mobileSuccessResponse(): Response {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Signed In — Expense Tracker</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; min-height: 100vh; margin: 0; align-items: center; justify-content: center; background: #0b1120; color: #f8fafc; padding: 24px; box-sizing: border-box; }
      .card { background: #111827; border: 1px solid #1e293b; border-radius: 16px; padding: 28px; max-width: 360px; width: 100%; text-align: center; }
      .icon { font-size: 40px; margin-bottom: 12px; }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { font-size: 14px; color: #94a3b8; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="icon">&#9989;</div>
      <h1>Sign-in complete!</h1>
      <p>You can close this browser tab and return to Expense Tracker.</p>
    </div>
  </body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      'Cache-Control': 'no-store',
    },
  });
}

function mobileRedirectResponse(targetUrl: string): Response {
  const safeHref = escapeHtmlAttribute(targetUrl);
  const safeJsonUrl = JSON.stringify(targetUrl).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Returning to Expense Tracker...</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; min-height: 100vh; margin: 0; align-items: center; justify-content: center; background: #0b1120; color: #f8fafc; padding: 24px; box-sizing: border-box; }
      .card { background: #111827; border: 1px solid #1e293b; border-radius: 16px; padding: 28px; max-width: 360px; width: 100%; text-align: center; }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { font-size: 14px; color: #94a3b8; margin: 0 0 20px; line-height: 1.5; }
      a.btn { display: block; background: #4f46e5; color: #fff; text-decoration: none; font-weight: 600; padding: 13px 20px; border-radius: 10px; font-size: 15px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Sign-in complete</h1>
      <p>Tap below if the app does not reopen automatically.</p>
      <a class="btn" href="${safeHref}">Open Expense Tracker</a>
    </div>
    <script>
      window.location.href = ${safeJsonUrl};
    </script>
  </body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      'Cache-Control': 'no-store',
    },
  });
}

router.get('/google', (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET || !c.env.GOOGLE_CALLBACK_URL) {
    return c.json({ error: 'Google OAuth is not configured on the server' }, 503);
  }

  let state = 'web';
  const platform = c.req.query('platform');
  if (platform === 'mobile') {
    const nonce = (c.req.query('nonce') || '').trim();
    const redirectUri = c.req.query('redirect_uri');
    if (/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
      state = `mobile_poll:${nonce}`;
    } else if (isAllowedMobileRedirect(c.env, redirectUri)) {
      state = `mobile:${encodeBase64Url(redirectUri!.trim())}`;
    } else {
      state = 'mobile';
    }
  } else {
    const returnTo = (c.req.query('return_to') || '').trim().replace(/\/+$/, '');
    if (returnTo && isAllowedWebOrigin(c.env, returnTo)) {
      state = `web:${encodeBase64Url(returnTo)}`;
    }
  }

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', c.env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', c.env.GOOGLE_CALLBACK_URL);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'select_account');

  return c.redirect(authUrl.toString(), 302);
});

router.get('/google-callback', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET || !c.env.GOOGLE_CALLBACK_URL) {
    return c.json({ error: 'Google OAuth is not configured on the server' }, 503);
  }

  const fallbackFailure = `${getClientUrl(c.env)}/login?error=oauth_failed`;
  const code = c.req.query('code');
  if (!code) {
    return c.redirect(fallbackFailure, 302);
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: c.env.GOOGLE_CALLBACK_URL,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    return c.redirect(fallbackFailure, 302);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return c.redirect(fallbackFailure, 302);
  }

  const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!profileRes.ok) {
    return c.redirect(fallbackFailure, 302);
  }

  const profile = (await profileRes.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };

  if (!profile.sub || !profile.email) {
    return c.redirect(fallbackFailure, 302);
  }

  const user = await userModel.upsertFromGoogle(c.env, {
    googleId: profile.sub,
    email: profile.email,
    name: profile.name || profile.email,
    picture: profile.picture || null,
  });

  const token = await signToken(c.env, user);
  const encodedToken = encodeURIComponent(token);
  const rawState = c.req.query('state') || '';

  if (rawState.startsWith('mobile_poll:')) {
    const nonce = rawState.slice('mobile_poll:'.length);
    if (/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
      await userModel.storeMobileAuthNonce(c.env, nonce, token, 120);
    }
    return mobileSuccessResponse();
  }

  if (rawState.startsWith('mobile:')) {
    try {
      const decoded = decodeBase64Url(rawState.slice(7));
      if (isAllowedMobileRedirect(c.env, decoded)) {
        const sep = decoded.includes('?') ? '&' : '?';
        return mobileRedirectResponse(`${decoded}${sep}token=${encodedToken}`);
      }
    } catch {
      // Fall through to default MOBILE_SCHEME
    }
    return mobileRedirectResponse(`${getMobileScheme(c.env)}?token=${encodedToken}`);
  }

  if (rawState === 'mobile') {
    return mobileRedirectResponse(`${getMobileScheme(c.env)}?token=${encodedToken}`);
  }

  if (rawState.startsWith('web:')) {
    try {
      const decoded = decodeBase64Url(rawState.slice(4));
      if (isAllowedWebOrigin(c.env, decoded)) {
        return c.redirect(`${decoded}/login?token=${encodedToken}`, 302);
      }
    } catch {
      // Fall through to default CLIENT_URL
    }
  }

  return c.redirect(`${getClientUrl(c.env)}/login?token=${encodedToken}`, 302);
});

router.get('/mobile-session/:nonce', async (c) => {
  const nonce = c.req.param('nonce').trim();
  if (!/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
    return c.json({ error: 'Invalid session nonce' }, 400);
  }
  const token = await userModel.consumeMobileAuthNonce(c.env, nonce);
  if (!token) {
    return c.json({ status: 'pending' });
  }
  return c.json({ status: 'ready', token });
});

router.get('/me', requireAuth, async (c) => {
  const user = c.get('user');
  const households = await userModel.getUserHouseholds(c.env, user.id);
  return c.json({ user, households });
});

router.post('/logout', (c) => {
  return c.json({ ok: true });
});

router.get('/households', requireAuth, async (c) => {
  const user = c.get('user');
  const userHouseholds = await userModel.getUserHouseholds(c.env, user.id);
  const households = await Promise.all(
    userHouseholds.map(async (household) => {
      const members = await userModel.getHouseholdMembers(c.env, household.id);
      const pending_requests =
        household.role === 'admin'
          ? await userModel.getHouseholdJoinRequests(c.env, household.id)
          : [];
      return {
        ...household,
        members,
        pending_requests,
      };
    })
  );
  return c.json({ households });
});

router.post('/households', requireAuth, async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const name = body?.name;
  if (typeof name !== 'string' || name.trim() === '') {
    throw new AppError('Household name must be a non-empty string', 400);
  }

  const household = await userModel.createHousehold(c.env, name.trim(), user.id);
  return c.json({ household }, 201);
});

router.get('/households/join-requests', requireAuth, async (c) => {
  const user = c.get('user');
  const requests = await userModel.getUserJoinRequests(c.env, user.id);
  return c.json({ requests });
});

router.delete('/households/join-requests/:requestId', requireAuth, async (c) => {
  const user = c.get('user');
  const requestId = parsePositiveInt(c.req.param('requestId'), 'requestId');
  const cancelled = await userModel.cancelJoinRequest(c.env, requestId, user.id);
  if (!cancelled) {
    throw new AppError('Pending join request not found', 404);
  }
  return c.json({ ok: true, id: requestId });
});

router.post('/households/join', requireAuth, async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const rawCode = (body?.invite_code ?? body?.inviteCode ?? '') as unknown;
  if (typeof rawCode !== 'string' || rawCode.trim() === '') {
    throw new AppError('Invite code is required', 400);
  }

  const household = await userModel.findHouseholdByInviteCode(c.env, rawCode);
  if (!household) {
    throw new AppError(
      'No household found with that invite code. Please check the code and try again.',
      404
    );
  }

  const existingMembership = await userModel.isHouseholdMember(
    c.env,
    household.id,
    user.id
  );
  if (existingMembership) {
    throw new AppError('You are already a member of this household', 409);
  }

  const { request, alreadyPending } = await userModel.createJoinRequest(
    c.env,
    household.id,
    user.id
  );

  return c.json(
    {
      status: 'pending',
      alreadyPending,
      request,
    },
    alreadyPending ? 200 : 202
  );
});

router.post('/households/:id/requests/:requestId/approve', requireAuth, async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'householdId');
  const requestId = parsePositiveInt(c.req.param('requestId'), 'requestId');

  const callerMembership = await userModel.isHouseholdMember(c.env, householdId, user.id);
  if (!callerMembership || callerMembership.role !== 'admin') {
    throw new AppError('Only household admins can approve join requests', 403);
  }

  const existing = await userModel.findJoinRequestById(c.env, requestId);
  if (!existing || String(existing.household_id) !== String(householdId)) {
    throw new AppError('Join request not found for this household', 404);
  }
  if (existing.status !== 'pending') {
    throw new AppError(`Join request has already been ${existing.status}`, 409);
  }

  const updated = await userModel.reviewJoinRequest(c.env, requestId, user.id, 'approve');
  if (!updated) {
    throw new AppError('Join request is no longer pending', 409);
  }

  return c.json({ request: updated });
});

router.post('/households/:id/requests/:requestId/reject', requireAuth, async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'householdId');
  const requestId = parsePositiveInt(c.req.param('requestId'), 'requestId');

  const callerMembership = await userModel.isHouseholdMember(c.env, householdId, user.id);
  if (!callerMembership || callerMembership.role !== 'admin') {
    throw new AppError('Only household admins can reject join requests', 403);
  }

  const existing = await userModel.findJoinRequestById(c.env, requestId);
  if (!existing || String(existing.household_id) !== String(householdId)) {
    throw new AppError('Join request not found for this household', 404);
  }
  if (existing.status !== 'pending') {
    throw new AppError(`Join request has already been ${existing.status}`, 409);
  }

  const updated = await userModel.reviewJoinRequest(c.env, requestId, user.id, 'reject');
  if (!updated) {
    throw new AppError('Join request is no longer pending', 409);
  }

  return c.json({ request: updated });
});

router.patch('/households/:id/settings', requireAuth, async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'householdId');
  const callerMembership = await userModel.isHouseholdMember(c.env, householdId, user.id);
  if (!callerMembership || callerMembership.role !== 'admin') {
    throw new AppError('Only household admins can update household settings', 403);
  }

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const rawEnableContributors =
    body?.enable_contributors ?? body?.enableContributors;
  if (typeof rawEnableContributors !== 'boolean') {
    throw new AppError('enable_contributors must be a boolean', 400);
  }

  const updated = await userModel.updateHouseholdSettings(c.env, householdId, {
    enableContributors: rawEnableContributors,
  });
  if (!updated) {
    throw new AppError('Household not found', 404);
  }

  return c.json({
    household: {
      ...updated,
      role: callerMembership.role,
    },
  });
});

router.post('/households/:id/invite', requireAuth, async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'householdId');
  const body = await c.req.json().catch(() => null);
  const { email, role } = validateInvitePayload(body);

  const callerMembership = await userModel.isHouseholdMember(c.env, householdId, user.id);
  if (!callerMembership) {
    throw new AppError('You are not a member of this household', 403);
  }

  const targetUser = await userModel.findByEmail(c.env, email);
  if (!targetUser) {
    throw new AppError(
      'User not found. They must sign in with Google SSO before being invited to a household.',
      404
    );
  }

  const membership = await userModel.addMemberToHousehold(
    c.env,
    householdId,
    targetUser.id,
    role
  );

  return c.json({
    membership,
    member: {
      id: targetUser.id,
      name: targetUser.name,
      email: targetUser.email,
      picture: targetUser.picture,
      role: (membership && (membership.role as string)) || role,
    },
  });
});

router.delete('/households/:id/members/:userId', requireAuth, async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'householdId');
  const targetUserId = parsePositiveInt(c.req.param('userId'), 'userId');

  const callerMembership = await userModel.isHouseholdMember(c.env, householdId, user.id);
  if (!callerMembership) {
    throw new AppError('You are not a member of this household', 403);
  }

  const isSelf = String(targetUserId) === String(user.id);
  if (!isSelf && callerMembership.role !== 'admin') {
    throw new AppError('Only household admins can remove other members', 403);
  }

  const members = await userModel.getHouseholdMembers(c.env, householdId);
  const targetMember = members.find((m) => String(m.id) === String(targetUserId));
  if (!targetMember) {
    throw new AppError('Member not found in this household', 404);
  }

  if (targetMember.role === 'admin' && members.length > 1) {
    const adminCount = members.filter((m) => m.role === 'admin').length;
    if (adminCount <= 1) {
      throw new AppError(
        'Cannot remove the last admin while other members remain in the household',
        400
      );
    }
  }

  const removed = await userModel.removeMemberFromHousehold(
    c.env,
    householdId,
    targetUserId
  );
  if (!removed) {
    throw new AppError('Member not found in this household', 404);
  }

  return c.json({ ok: true, householdId, userId: targetUserId });
});

export default router;
