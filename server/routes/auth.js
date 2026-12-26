const crypto = require('crypto');
const express = require('express');
const passport = require('passport');
const userModel = require('../models/userModel');
const { requireAuth, signToken } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const {
  parsePositiveInt,
  validateInvitePayload,
} = require('../services/validation');

const router = express.Router();

function getAllowedClientOrigins() {
  const raw = process.env.CLIENT_URL || 'http://localhost:5173';
  return raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function getClientUrl() {
  const origins = getAllowedClientOrigins();
  return origins[0] || 'http://localhost:5173';
}

function isAllowedWebOrigin(origin) {
  if (typeof origin !== 'string') {
    return false;
  }
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedClientOrigins().includes(normalized);
}

function getMobileScheme() {
  return process.env.MOBILE_SCHEME || 'expensetracker://auth';
}

/**
 * Destroy any active Express session, clear the session cookie, and respond.
 */
function finalizeLogout(req, res, next) {
  const clearAndRespond = () => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  };

  if (req.session && typeof req.session.destroy === 'function') {
    if (req.session.destroy.length > 0) {
      return req.session.destroy((err) => {
        if (err) {
          return next(err);
        }
        return clearAndRespond();
      });
    }
    req.session.destroy();
  }

  return clearAndRespond();
}

function isAllowedMobileRedirect(uri) {
  if (typeof uri !== 'string') {
    return false;
  }
  const trimmed = uri.trim();
  const configured = getMobileScheme();
  return (
    trimmed.startsWith('expensetracker://') ||
    trimmed.startsWith('exp://') ||
    trimmed.startsWith('exps://') ||
    (configured && trimmed.startsWith(configured))
  );
}

function escapeHtmlAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Short-lived one-time store for mobile OAuth polling (avoids flaky custom-scheme redirects in Expo Go)
const MOBILE_AUTH_TTL_MS = 2 * 60 * 1000;
const mobileAuthSessions = new Map();

function storeMobileAuthToken(nonce, token) {
  const now = Date.now();
  for (const [key, entry] of mobileAuthSessions.entries()) {
    if (entry.expiresAt <= now) {
      mobileAuthSessions.delete(key);
    }
  }
  mobileAuthSessions.set(nonce, {
    token,
    expiresAt: now + MOBILE_AUTH_TTL_MS,
  });
}

function consumeMobileAuthToken(nonce) {
  const entry = mobileAuthSessions.get(nonce);
  if (!entry) {
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    mobileAuthSessions.delete(nonce);
    return null;
  }
  mobileAuthSessions.delete(nonce);
  return entry.token;
}

function sendMobileSuccessPage(res) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'"
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Signed In — Expense Tracker</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; min-height: 100vh; margin: 0; align-items: center; justify-content: center; background: #f8fafc; color: #0f172a; padding: 24px; box-sizing: border-box; }
      .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; max-width: 360px; width: 100%; text-align: center; box-shadow: 0 6px 20px rgba(15, 23, 42, 0.06); }
      .icon { font-size: 40px; margin-bottom: 12px; }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { font-size: 14px; color: #64748b; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="icon">&#9989;</div>
      <h1>Sign-in complete!</h1>
      <p>You can close this browser tab and return to Expense Tracker.</p>
    </div>
  </body>
</html>`);
}

function sendMobileRedirectPage(_req, res, targetUrl) {
  const safeHref = escapeHtmlAttribute(targetUrl);
  const safeJsonUrl = JSON.stringify(targetUrl).replace(/</g, '\\u003c');

  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
  );
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).type('html').send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Returning to Expense Tracker...</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; min-height: 100vh; margin: 0; align-items: center; justify-content: center; background: #f8fafc; color: #0f172a; padding: 24px; box-sizing: border-box; }
      .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; max-width: 360px; width: 100%; text-align: center; box-shadow: 0 6px 20px rgba(15, 23, 42, 0.06); }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { font-size: 14px; color: #64748b; margin: 0 0 20px; line-height: 1.5; }
      a.btn { display: block; background: #4f46e5; color: #fff; text-decoration: none; font-weight: 600; padding: 13px 20px; border-radius: 10px; font-size: 15px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Sign-in complete</h1>
      <p>Please reload Expense Tracker on your phone so it uses the updated sign-in flow.</p>
      <a class="btn" href="${safeHref}">Open Expense Tracker</a>
    </div>
    <script>
      window.location.href = ${safeJsonUrl};
    </script>
  </body>
</html>`);
}

/**
 * GET /google
 * Initiate Google OAuth authentication for web or mobile clients.
 */
router.get('/google', (req, res, next) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(503).json({
      error: 'Google OAuth is not configured on the server',
    });
  }

  let state = 'web';
  if (req.query.platform === 'mobile') {
    const nonce = typeof req.query.nonce === 'string' ? req.query.nonce.trim() : '';
    const redirectUri = req.query.redirect_uri;
    if (/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
      state = `mobile_poll:${nonce}`;
    } else if (isAllowedMobileRedirect(redirectUri)) {
      state = `mobile:${Buffer.from(redirectUri.trim(), 'utf8').toString('base64url')}`;
    } else {
      state = 'mobile';
    }
  } else {
    const returnTo = typeof req.query.return_to === 'string' ? req.query.return_to.trim().replace(/\/+$/, '') : '';
    if (isAllowedWebOrigin(returnTo)) {
      state = `web:${Buffer.from(returnTo, 'utf8').toString('base64url')}`;
    }
  }

  return passport.authenticate('google', {
    scope: ['profile', 'email'],
    state,
  })(req, res, next);
});

/**
 * GET /google-callback
 * Handle Google OAuth callback, issue a JWT, and redirect to web or mobile client.
 */
router.get(
  '/google-callback',
  (req, res, next) => {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
      return res.status(503).json({
        error: 'Google OAuth is not configured on the server',
      });
    }

    return passport.authenticate('google', {
      failureRedirect: `${getClientUrl()}/login?error=oauth_failed`,
    })(req, res, next);
  },
  (req, res) => {
    const token = signToken(req.user);
    const encodedToken = encodeURIComponent(token);
    const rawState = typeof req.query.state === 'string' ? req.query.state : '';

    if (rawState.startsWith('mobile_poll:')) {
      const nonce = rawState.slice('mobile_poll:'.length);
      if (/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
        storeMobileAuthToken(nonce, token);
      }
      return sendMobileSuccessPage(res);
    }

    if (rawState.startsWith('mobile:')) {
      try {
        const decoded = Buffer.from(rawState.slice(7), 'base64url').toString('utf8');
        if (isAllowedMobileRedirect(decoded)) {
          const separator = decoded.includes('?') ? '&' : '?';
          return sendMobileRedirectPage(req, res, `${decoded}${separator}token=${encodedToken}`);
        }
      } catch (_err) {
        // Fall through to default MOBILE_SCHEME
      }
      return sendMobileRedirectPage(req, res, `${getMobileScheme()}?token=${encodedToken}`);
    }

    if (rawState === 'mobile') {
      return sendMobileRedirectPage(req, res, `${getMobileScheme()}?token=${encodedToken}`);
    }

    if (rawState.startsWith('web:')) {
      try {
        const decoded = Buffer.from(rawState.slice(4), 'base64url').toString('utf8');
        if (isAllowedWebOrigin(decoded)) {
          return res.redirect(`${decoded}/login?token=${encodedToken}`);
        }
      } catch (_err) {
        // Fall through to default CLIENT_URL
      }
    }

    return res.redirect(`${getClientUrl()}/login?token=${encodedToken}`);
  }
);

/**
 * GET /mobile-session/:nonce
 * One-time polling endpoint for mobile OAuth sign-in completion.
 */
router.get('/mobile-session/:nonce', (req, res) => {
  const nonce = typeof req.params.nonce === 'string' ? req.params.nonce.trim() : '';
  if (!/^[a-fA-F0-9]{16,64}$/.test(nonce)) {
    return res.status(400).json({ error: 'Invalid session nonce' });
  }
  const token = consumeMobileAuthToken(nonce);
  if (!token) {
    return res.json({ status: 'pending' });
  }
  return res.json({ status: 'ready', token });
});

/**
 * GET /me
 * Return the authenticated user and their households.
 */
router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const households = await userModel.getUserHouseholds(req.user.id);
    res.json({ user: req.user, households });
  })
);

/**
 * POST /logout
 * Log out the user, destroy any session, and clear the session cookie.
 */
router.post('/logout', (req, res, next) => {
  if (typeof req.logout === 'function') {
    if (req.logout.length > 0) {
      return req.logout((err) => {
        if (err) {
          return next(err);
        }
        return finalizeLogout(req, res, next);
      });
    }
    req.logout();
  }

  return finalizeLogout(req, res, next);
});

/**
 * GET /households
 * Return all households for the authenticated user including each household's members.
 */
router.get(
  '/households',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userHouseholds = await userModel.getUserHouseholds(req.user.id);
    const households = await Promise.all(
      userHouseholds.map(async (household) => {
        const members = await userModel.getHouseholdMembers(household.id);
        const pending_requests =
          household.role === 'admin'
            ? await userModel.getHouseholdJoinRequests(household.id)
            : [];
        return {
          ...household,
          members,
          pending_requests,
        };
      })
    );
    res.json({ households });
  })
);

/**
 * POST /households
 * Create a new household with the authenticated user as admin.
 */
router.post(
  '/households',
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = req.body && req.body.name;
    if (typeof name !== 'string' || name.trim() === '') {
      throw new AppError('Household name must be a non-empty string', 400);
    }

    const household = await userModel.createHousehold(name.trim(), req.user.id);
    res.status(201).json({ household });
  })
);

/**
 * GET /households/join-requests
 * List the authenticated user's own pending and rejected household join requests.
 */
router.get(
  '/households/join-requests',
  requireAuth,
  asyncHandler(async (req, res) => {
    const requests = await userModel.getUserJoinRequests(req.user.id);
    res.json({ requests });
  })
);

/**
 * DELETE /households/join-requests/:requestId
 * Cancel one of the authenticated user's own pending join requests.
 */
router.delete(
  '/households/join-requests/:requestId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const requestId = parsePositiveInt(req.params.requestId, 'requestId');
    const cancelled = await userModel.cancelJoinRequest(requestId, req.user.id);
    if (!cancelled) {
      throw new AppError('Pending join request not found', 404);
    }
    res.json({ ok: true, id: requestId });
  })
);

/**
 * POST /households/join
 * Submit a join request for an existing household using its invite code.
 * A household admin must approve the request before the user becomes a member.
 */
router.post(
  '/households/join',
  requireAuth,
  asyncHandler(async (req, res) => {
    const rawCode =
      (req.body && (req.body.invite_code ?? req.body.inviteCode)) || '';
    if (typeof rawCode !== 'string' || rawCode.trim() === '') {
      throw new AppError('Invite code is required', 400);
    }

    const household = await userModel.findHouseholdByInviteCode(rawCode);
    if (!household) {
      throw new AppError(
        'No household found with that invite code. Please check the code and try again.',
        404
      );
    }

    const existingMembership = await userModel.isHouseholdMember(
      household.id,
      req.user.id
    );
    if (existingMembership) {
      throw new AppError('You are already a member of this household', 409);
    }

    const { request, alreadyPending } = await userModel.createJoinRequest(
      household.id,
      req.user.id
    );

    res.status(alreadyPending ? 200 : 202).json({
      status: 'pending',
      alreadyPending,
      request,
    });
  })
);

/**
 * POST /households/:id/requests/:requestId/approve
 * Admin-only: approve a pending join request and add the requester as a member.
 */
router.post(
  '/households/:id/requests/:requestId/approve',
  requireAuth,
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'householdId');
    const requestId = parsePositiveInt(req.params.requestId, 'requestId');

    const callerMembership = await userModel.isHouseholdMember(
      householdId,
      req.user.id
    );
    if (!callerMembership || callerMembership.role !== 'admin') {
      throw new AppError('Only household admins can approve join requests', 403);
    }

    const existing = await userModel.findJoinRequestById(requestId);
    if (!existing || String(existing.household_id) !== String(householdId)) {
      throw new AppError('Join request not found for this household', 404);
    }
    if (existing.status !== 'pending') {
      throw new AppError(`Join request has already been ${existing.status}`, 409);
    }

    const updated = await userModel.reviewJoinRequest(
      requestId,
      req.user.id,
      'approve'
    );
    if (!updated) {
      throw new AppError('Join request is no longer pending', 409);
    }

    res.json({ request: updated });
  })
);

/**
 * POST /households/:id/requests/:requestId/reject
 * Admin-only: reject a pending join request.
 */
router.post(
  '/households/:id/requests/:requestId/reject',
  requireAuth,
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'householdId');
    const requestId = parsePositiveInt(req.params.requestId, 'requestId');

    const callerMembership = await userModel.isHouseholdMember(
      householdId,
      req.user.id
    );
    if (!callerMembership || callerMembership.role !== 'admin') {
      throw new AppError('Only household admins can reject join requests', 403);
    }

    const existing = await userModel.findJoinRequestById(requestId);
    if (!existing || String(existing.household_id) !== String(householdId)) {
      throw new AppError('Join request not found for this household', 404);
    }
    if (existing.status !== 'pending') {
      throw new AppError(`Join request has already been ${existing.status}`, 409);
    }

    const updated = await userModel.reviewJoinRequest(
      requestId,
      req.user.id,
      'reject'
    );
    if (!updated) {
      throw new AppError('Join request is no longer pending', 409);
    }

    res.json({ request: updated });
  })
);

/**
 * PATCH /households/:id/settings
 * Admin-only: update household settings (e.g., enable_contributors).
 */
router.patch(
  '/households/:id/settings',
  requireAuth,
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'householdId');
    const callerMembership = await userModel.isHouseholdMember(
      householdId,
      req.user.id
    );
    if (!callerMembership || callerMembership.role !== 'admin') {
      throw new AppError('Only household admins can update household settings', 403);
    }

    const rawEnableContributors =
      req.body && (req.body.enable_contributors ?? req.body.enableContributors);
    if (typeof rawEnableContributors !== 'boolean') {
      throw new AppError('enable_contributors must be a boolean', 400);
    }

    const updated = await userModel.updateHouseholdSettings(householdId, {
      enableContributors: rawEnableContributors,
    });
    if (!updated) {
      throw new AppError('Household not found', 404);
    }

    res.json({
      household: {
        ...updated,
        role: callerMembership.role,
      },
    });
  })
);

/**
 * POST /households/:id/invite
 * Invite an existing Google SSO user to a household by email.
 */
router.post(
  '/households/:id/invite',
  requireAuth,
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'householdId');
    const { email, role } = validateInvitePayload(req.body);

    const callerMembership = await userModel.isHouseholdMember(
      householdId,
      req.user.id
    );
    if (!callerMembership) {
      throw new AppError('You are not a member of this household', 403);
    }

    const targetUser = await userModel.findByEmail(email);
    if (!targetUser) {
      throw new AppError(
        'User not found. They must sign in with Google SSO before being invited to a household.',
        404
      );
    }

    const membership = await userModel.addMemberToHousehold(
      householdId,
      targetUser.id,
      role
    );

    res.json({
      membership,
      member: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        picture: targetUser.picture,
        role: (membership && membership.role) || role,
      },
    });
  })
);

/**
 * DELETE /households/:id/members/:userId
 * Remove a member from a household (admins can remove members; any member can leave).
 */
router.delete(
  '/households/:id/members/:userId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'householdId');
    const targetUserId = parsePositiveInt(req.params.userId, 'userId');

    const callerMembership = await userModel.isHouseholdMember(
      householdId,
      req.user.id
    );
    if (!callerMembership) {
      throw new AppError('You are not a member of this household', 403);
    }

    const isSelf = String(targetUserId) === String(req.user.id);
    if (!isSelf && callerMembership.role !== 'admin') {
      throw new AppError('Only household admins can remove other members', 403);
    }

    const members = await userModel.getHouseholdMembers(householdId);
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
      householdId,
      targetUserId
    );
    if (!removed) {
      throw new AppError('Member not found in this household', 404);
    }

    res.json({ ok: true, householdId, userId: targetUserId });
  })
);

module.exports = router;
