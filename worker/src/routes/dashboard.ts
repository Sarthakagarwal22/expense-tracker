import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { AppError } from '../errors';
import * as dashboardModel from '../models/dashboardModel';
import * as userModel from '../models/userModel';
import { isValidDateString, parsePositiveInt } from '../validation';
import type { AppEnv, WorkerBindings } from '../types';

const VALID_PERIODS = new Set(['weekly', 'monthly']);
const DEFAULT_PERIOD = 'monthly';
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 24;

const router = new Hono<AppEnv>();
router.use('*', requireAuth);

async function ensureHouseholdMember(
  env: WorkerBindings,
  householdId: number | string,
  userId: number | string
) {
  const membership = await userModel.isHouseholdMember(env, householdId, userId);
  if (!membership) {
    throw new AppError('You are not a member of this household', 403);
  }
  return membership;
}

function parseOptionalDate(value: string | undefined, fieldName: string): string | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (!isValidDateString(value)) {
    throw new AppError(`${fieldName} must be a valid YYYY-MM-DD date`, 400);
  }
  return value;
}

function parsePeriod(value: string | undefined): 'weekly' | 'monthly' {
  if (value === undefined || value === '') {
    return DEFAULT_PERIOD;
  }
  if (!VALID_PERIODS.has(value)) {
    throw new AppError("period must be either 'weekly' or 'monthly'", 400);
  }
  return value as 'weekly' | 'monthly';
}

function parseLimit(value: string | undefined): number {
  if (value === undefined || value === '') {
    return DEFAULT_LIMIT;
  }
  const parsed = parsePositiveInt(value, 'limit');
  if (parsed > MAX_LIMIT) {
    throw new AppError(`limit must be between 1 and ${MAX_LIMIT}`, 400);
  }
  return parsed;
}

router.get('/households', async (c) => {
  const user = c.get('user');
  const households = await userModel.getUserHouseholds(c.env, user.id);
  return c.json({ households });
});

router.get('/households/:id/stats', async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'id');
  await ensureHouseholdMember(c.env, householdId, user.id);

  const startDate = parseOptionalDate(c.req.query('startDate'), 'startDate');
  const endDate = parseOptionalDate(c.req.query('endDate'), 'endDate');

  const stats = await dashboardModel.getHouseholdStats(c.env, householdId, {
    startDate,
    endDate,
  });
  return c.json(stats);
});

router.get('/households/:id/summary', async (c) => {
  const user = c.get('user');
  const householdId = parsePositiveInt(c.req.param('id'), 'id');
  await ensureHouseholdMember(c.env, householdId, user.id);

  const period = parsePeriod(c.req.query('period'));
  const limit = parseLimit(c.req.query('limit'));
  const startDate = parseOptionalDate(c.req.query('startDate'), 'startDate');
  const endDate = parseOptionalDate(c.req.query('endDate'), 'endDate');

  const summary = await dashboardModel.getHouseholdSummary(c.env, householdId, {
    period,
    limit,
    startDate,
    endDate,
  });
  return c.json(summary);
});

export default router;
