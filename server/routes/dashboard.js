const express = require('express');
const dashboardModel = require('../models/dashboardModel');
const userModel = require('../models/userModel');
const { requireAuth } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const { parsePositiveInt, isValidDateString } = require('../services/validation');

const VALID_PERIODS = new Set(['weekly', 'monthly']);
const DEFAULT_PERIOD = 'monthly';
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 24;

const router = express.Router();

router.use(requireAuth);

/**
 * Verifies that a user belongs to the specified household, throwing 403 otherwise.
 * @param {number|string} householdId
 * @param {number|string} userId
 * @returns {Promise<object>}
 */
async function ensureHouseholdMember(householdId, userId) {
  const membership = await userModel.isHouseholdMember(householdId, userId);
  if (!membership) {
    throw new AppError('You are not a member of this household', 403);
  }
  return membership;
}

/**
 * Parses and validates an optional YYYY-MM-DD query date parameter.
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string|undefined}
 */
function parseOptionalDate(value, fieldName) {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (!isValidDateString(value)) {
    throw new AppError(`${fieldName} must be a valid YYYY-MM-DD date`, 400);
  }
  return value;
}

/**
 * Parses and validates the optional summary period query parameter.
 * @param {unknown} value
 * @returns {'weekly'|'monthly'}
 */
function parsePeriod(value) {
  if (value === undefined || value === '') {
    return DEFAULT_PERIOD;
  }
  if (typeof value !== 'string' || !VALID_PERIODS.has(value)) {
    throw new AppError("period must be either 'weekly' or 'monthly'", 400);
  }
  return value;
}

/**
 * Parses and validates the optional summary limit query parameter (1..24).
 * @param {unknown} value
 * @returns {number}
 */
function parseLimit(value) {
  if (value === undefined || value === '') {
    return DEFAULT_LIMIT;
  }
  const parsed = parsePositiveInt(value, 'limit');
  if (parsed > MAX_LIMIT) {
    throw new AppError(`limit must be between 1 and ${MAX_LIMIT}`, 400);
  }
  return parsed;
}

router.get(
  '/households',
  asyncHandler(async (req, res) => {
    const households = await userModel.getUserHouseholds(req.user.id);
    res.json({ households });
  })
);

router.get(
  '/households/:id/stats',
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'id');
    await ensureHouseholdMember(householdId, req.user.id);

    const startDate = parseOptionalDate(req.query.startDate, 'startDate');
    const endDate = parseOptionalDate(req.query.endDate, 'endDate');

    const stats = await dashboardModel.getHouseholdStats(householdId, {
      startDate,
      endDate,
    });
    res.json(stats);
  })
);

router.get(
  '/households/:id/summary',
  asyncHandler(async (req, res) => {
    const householdId = parsePositiveInt(req.params.id, 'id');
    await ensureHouseholdMember(householdId, req.user.id);

    const period = parsePeriod(req.query.period);
    const limit = parseLimit(req.query.limit);
    const startDate = parseOptionalDate(req.query.startDate, 'startDate');
    const endDate = parseOptionalDate(req.query.endDate, 'endDate');

    const summary = await dashboardModel.getHouseholdSummary(householdId, {
      period,
      limit,
      startDate,
      endDate,
    });
    res.json(summary);
  })
);

module.exports = router;
