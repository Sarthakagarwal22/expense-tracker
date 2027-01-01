const express = require('express');
const { query } = require('../config/database');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler, AppError } = require('../middleware/errorHandler');
const userModel = require('../models/userModel');
const categoryModel = require('../models/categoryModel');
const expenseModel = require('../models/expenseModel');
const automationTokenModel = require('../models/automationTokenModel');
const { parseBankNotification } = require('../services/smsParser');
const { parsePositiveInt } = require('../services/validation');

const router = express.Router();

function extractAutomationToken(req) {
  const headerToken =
    req.headers['x-automation-token'] || req.headers['X-Automation-Token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }

  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate.startsWith(automationTokenModel.TOKEN_PREFIX)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Shared handler for POST /api/expenses/from-sms (and /api/automation/from-sms).
 * Authenticated exclusively by a scoped personal automation token (never logs raw SMS text).
 */
const handleFromSms = asyncHandler(async (req, res) => {
  const rawToken = extractAutomationToken(req);
  if (!rawToken) {
    throw new AppError(
      'Missing automation token. Pass Authorization: Bearer et_auto_... or X-Automation-Token header.',
      401
    );
  }

  const resolved = await automationTokenModel.findActiveByRawToken(rawToken);
  if (!resolved) {
    throw new AppError('Invalid or revoked automation token', 401);
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  const sender =
    typeof req.body?.sender === 'string' ? req.body.sender.trim() : null;

  if (!text) {
    throw new AppError('SMS text is required', 400);
  }

  const categories = await categoryModel.listCategories(resolved.household_id);
  const parsed = parseBankNotification(text, categories, sender);

  const isBookable =
    parsed.isTransaction &&
    (parsed.isDebit || parsed.isRefund) &&
    parsed.amount !== null &&
    parsed.amount !== 0;

  if (!isBookable) {
    return res.status(200).json({
      created: false,
      skipped: true,
      smsKind: parsed.smsKind,
      reason: parsed.reason || 'Not a completed debit or refund transaction.',
    });
  }

  if (!parsed.canAutoBook) {
    return res.status(200).json({
      created: false,
      skipped: true,
      smsKind: parsed.smsKind,
      senderTrust: parsed.senderTrust,
      reason: parsed.reason || 'Sender could not be verified for auto-booking.',
    });
  }

  // Deduplicate by bank/UPI/UMRN reference ID when present
  if (parsed.refId) {
    const existing = await query(
      `SELECT id FROM expenses WHERE household_id = $1 AND source_ref = $2 LIMIT 1`,
      [resolved.household_id, parsed.refId]
    );
    if (existing.rows.length > 0) {
      return res.status(200).json({
        created: false,
        skipped: true,
        duplicate: true,
        expenseId: existing.rows[0].id,
        reason: `Duplicate transaction ref ${parsed.refId} already exists.`,
      });
    }
  }

  const enableContributors = resolved.enable_contributors !== false;
  const created = await expenseModel.createExpense({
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
      `UPDATE expenses SET source_ref = $1 WHERE id = $2`,
      [parsed.refId, created.id]
    ).catch(() => {
      // Ignore if concurrent duplicate write occurred
    });
  }

  return res.status(201).json({
    created: true,
    expense: created,
    classification: {
      category: parsed.suggestedCategoryName,
      confidence: parsed.confidence,
      refId: parsed.refId,
      isRefund: Boolean(parsed.isRefund),
    },
  });
});

router.post('/from-sms', handleFromSms);

router.get(
  '/tokens',
  requireAuth,
  asyncHandler(async (req, res) => {
    const tokens = await automationTokenModel.listByUser(req.user.id);
    res.json({ tokens });
  })
);

router.post(
  '/tokens',
  requireAuth,
  asyncHandler(async (req, res) => {
    let householdId = req.body?.householdId ?? req.body?.household_id;
    if (householdId !== undefined && householdId !== null && householdId !== '') {
      householdId = parsePositiveInt(householdId, 'householdId');
      const isMember = await userModel.isHouseholdMember(householdId, req.user.id);
      if (!isMember) {
        throw new AppError('You are not a member of this household', 403);
      }
    } else {
      const households = await userModel.getUserHouseholds(req.user.id);
      if (!households || households.length === 0) {
        throw new AppError('Create or join a household first', 400);
      }
      householdId = households[0].id;
    }

    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : 'iOS Shortcut';

    const { token, meta } = await automationTokenModel.createToken({
      userId: req.user.id,
      householdId,
      label,
    });

    res.status(201).json({
      token,
      tokenInfo: meta,
    });
  })
);

router.delete(
  '/tokens/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const removed = await automationTokenModel.revokeToken(id, req.user.id);
    if (!removed) {
      throw new AppError('Automation token not found', 404);
    }
    res.json({ ok: true, id: removed.id });
  })
);

module.exports = {
  router,
  handleFromSms,
};
