import { Hono, type Context } from 'hono';
import { query } from '../db';
import { requireAuth } from '../auth';
import { AppError } from '../errors';
import * as userModel from '../models/userModel';
import * as categoryModel from '../models/categoryModel';
import * as expenseModel from '../models/expenseModel';
import * as automationTokenModel from '../models/automationTokenModel';
import { parsePositiveInt } from '../validation';
import { parseBankNotification } from '../../../shared/sms-parser/notificationParser';
import type { AppEnv } from '../types';

const router = new Hono<AppEnv>();

function extractAutomationToken(c: Context<AppEnv>): string | null {
  const headerToken =
    c.req.header('x-automation-token') || c.req.header('X-Automation-Token');
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }

  const authHeader = c.req.header('authorization') || c.req.header('Authorization');
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate.startsWith(automationTokenModel.TOKEN_PREFIX)) {
      return candidate;
    }
  }

  return null;
}

export async function handleFromSms(c: Context<AppEnv>) {
  const rawToken = extractAutomationToken(c);
  if (!rawToken) {
    throw new AppError(
      'Missing automation token. Pass Authorization: Bearer et_auto_... or X-Automation-Token header.',
      401
    );
  }

  const resolved = await automationTokenModel.findActiveByRawToken(c.env, rawToken);
  if (!resolved) {
    throw new AppError('Invalid or revoked automation token', 401);
  }

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const sender = typeof body?.sender === 'string' ? body.sender.trim() : null;

  if (!text) {
    throw new AppError('SMS text is required', 400);
  }

  const categories = await categoryModel.listCategories(c.env, resolved.household_id);
  const parsed = parseBankNotification(text, categories, sender);

  const isBookable =
    parsed.isTransaction &&
    (parsed.isDebit || parsed.isRefund) &&
    parsed.amount !== null &&
    parsed.amount !== 0;

  if (!isBookable || parsed.amount === null) {
    return c.json(
      {
        created: false,
        skipped: true,
        smsKind: parsed.smsKind,
        reason: parsed.reason || 'Not a completed debit or refund transaction.',
      },
      200
    );
  }

  if (!parsed.canAutoBook) {
    return c.json(
      {
        created: false,
        skipped: true,
        smsKind: parsed.smsKind,
        senderTrust: parsed.senderTrust,
        reason: parsed.reason || 'Sender could not be verified for auto-booking.',
      },
      200
    );
  }

  if (parsed.refId) {
    const existing = await query<{ id: number }>(
      c.env,
      `SELECT id FROM expenses WHERE household_id = $1 AND source_ref = $2 LIMIT 1`,
      [resolved.household_id, parsed.refId]
    );
    if (existing.rows.length > 0) {
      return c.json(
        {
          created: false,
          skipped: true,
          duplicate: true,
          expenseId: existing.rows[0].id,
          reason: `Duplicate transaction ref ${parsed.refId} already exists.`,
        },
        200
      );
    }
  }

  const enableContributors = resolved.enable_contributors !== false;
  const created = await expenseModel.createExpense(c.env, {
    householdId: resolved.household_id,
    amount: parsed.amount,
    description:
      parsed.description || (parsed.isRefund ? 'Bank Refund' : 'Bank Expense'),
    date: parsed.date,
    categoryId: parsed.categoryId,
    createdBy: resolved.user_id,
    contributors: enableContributors
      ? [{ user_id: resolved.user_id, amount: parsed.amount }]
      : [],
  });

  if (parsed.refId && created?.id) {
    await query(
      c.env,
      `UPDATE expenses SET source_ref = $1 WHERE id = $2`,
      [parsed.refId, created.id]
    ).catch(() => {});
  }

  return c.json(
    {
      created: true,
      expense: created,
      classification: {
        category: parsed.suggestedCategoryName,
        confidence: parsed.confidence,
        refId: parsed.refId,
        isRefund: Boolean(parsed.isRefund),
      },
    },
    201
  );
}

router.post('/from-sms', handleFromSms);

router.get('/tokens', requireAuth, async (c) => {
  const user = c.get('user');
  const tokens = await automationTokenModel.listByUser(c.env, user.id);
  return c.json({ tokens });
});

router.post('/tokens', requireAuth, async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  let householdId: unknown = body?.householdId ?? body?.household_id;
  if (householdId !== undefined && householdId !== null && householdId !== '') {
    const parsedId = parsePositiveInt(householdId, 'householdId');
    const isMember = await userModel.isHouseholdMember(c.env, parsedId, user.id);
    if (!isMember) {
      throw new AppError('You are not a member of this household', 403);
    }
    householdId = parsedId;
  } else {
    const households = await userModel.getUserHouseholds(c.env, user.id);
    if (!households || households.length === 0) {
      throw new AppError('Create or join a household first', 400);
    }
    householdId = households[0].id;
  }

  const label =
    typeof body?.label === 'string' && body.label.trim()
      ? body.label.trim()
      : 'iOS Shortcut';

  const { token, meta } = await automationTokenModel.createToken(c.env, {
    userId: user.id,
    householdId: householdId as number,
    label,
  });

  return c.json({ token, tokenInfo: meta }, 201);
});

router.delete('/tokens/:id', requireAuth, async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const removed = await automationTokenModel.revokeToken(c.env, id, user.id);
  if (!removed) {
    throw new AppError('Automation token not found', 404);
  }
  return c.json({ ok: true, id: removed.id });
});

export default router;
