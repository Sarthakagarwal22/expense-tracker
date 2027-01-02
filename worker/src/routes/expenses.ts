import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { AppError } from '../errors';
import * as expenseModel from '../models/expenseModel';
import * as userModel from '../models/userModel';
import {
  isValidDateString,
  parseNonNegativeInt,
  parsePositiveInt,
  validateBatchExpensesPayload,
  validateContributorPayload,
  validateExpensePayload,
} from '../validation';
import type { AppEnv, WorkerBindings } from '../types';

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

async function getAuthorizedExpense(
  env: WorkerBindings,
  expenseId: number | string,
  userId: number | string
) {
  const expense = await expenseModel.findById(env, expenseId);
  if (!expense) {
    throw new AppError('Expense not found', 404);
  }
  await ensureHouseholdMember(env, expense.household_id as number, userId);
  return expense;
}

router.get('/', async (c) => {
  const user = c.get('user');
  const rawHouseholdId = c.req.query('household_id');
  const startDate = c.req.query('startDate');
  const endDate = c.req.query('endDate');
  const rawCategoryId = c.req.query('category_id');
  const search = c.req.query('search');
  const rawLimit = c.req.query('limit');
  const rawOffset = c.req.query('offset');

  let householdId: number;
  if (rawHouseholdId !== undefined && rawHouseholdId !== '') {
    householdId = parsePositiveInt(rawHouseholdId, 'household_id');
    await ensureHouseholdMember(c.env, householdId, user.id);
  } else {
    const households = await userModel.getUserHouseholds(c.env, user.id);
    if (!households || households.length === 0) {
      return c.json({ expenses: [] });
    }
    householdId = households[0].id;
  }

  let parsedStartDate: string | undefined;
  if (startDate !== undefined && startDate !== '') {
    if (!isValidDateString(startDate)) {
      throw new AppError('startDate must be a valid YYYY-MM-DD date', 400);
    }
    parsedStartDate = startDate;
  }

  let parsedEndDate: string | undefined;
  if (endDate !== undefined && endDate !== '') {
    if (!isValidDateString(endDate)) {
      throw new AppError('endDate must be a valid YYYY-MM-DD date', 400);
    }
    parsedEndDate = endDate;
  }

  const categoryId =
    rawCategoryId !== undefined && rawCategoryId !== ''
      ? parsePositiveInt(rawCategoryId, 'category_id')
      : undefined;

  const parsedSearch =
    typeof search === 'string' && search.trim() !== '' ? search.trim() : undefined;

  const effectiveLimit =
    rawLimit !== undefined && rawLimit !== ''
      ? Math.min(parsePositiveInt(rawLimit, 'limit'), 100)
      : 20;

  const effectiveOffset =
    rawOffset !== undefined && rawOffset !== ''
      ? parseNonNegativeInt(rawOffset, 'offset')
      : 0;

  const filterOptions = {
    householdId,
    startDate: parsedStartDate,
    endDate: parsedEndDate,
    categoryId,
    search: parsedSearch,
  };

  const [expenses, total] = await Promise.all([
    expenseModel.listExpenses(c.env, {
      ...filterOptions,
      limit: effectiveLimit,
      offset: effectiveOffset,
    }),
    expenseModel.countExpenses(c.env, filterOptions),
  ]);

  return c.json({
    expenses,
    pagination: {
      total,
      limit: effectiveLimit,
      offset: effectiveOffset,
      hasMore: effectiveOffset + expenses.length < total,
    },
  });
});

router.post('/bulk-delete', async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const rawIds = body?.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new AppError('ids must be a non-empty array of expense IDs', 400);
  }
  if (rawIds.length > 100) {
    throw new AppError('Cannot delete more than 100 expenses at once', 400);
  }

  const parsedIds = rawIds.map((rawId) => parsePositiveInt(rawId, 'id'));
  const result = await expenseModel.deleteExpensesBatch(c.env, parsedIds, user.id);
  return c.json({ ok: true, ...result });
});

router.get('/:id', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const expense = await getAuthorizedExpense(c.env, id, user.id);
  return c.json({ expense });
});

router.post('/', async (c) => {
  const user = c.get('user');
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const isBatch = Array.isArray(body?.expenses) || Array.isArray(body?.splits);

  if (isBatch) {
    const { items } = validateBatchExpensesPayload(body, { isUpdate: false });
    const uniqueHouseholdIds = new Set(items.map((i) => String(i.householdId)));
    for (const hid of uniqueHouseholdIds) {
      await ensureHouseholdMember(c.env, hid, user.id);
    }

    const expenses = await expenseModel.createExpensesBatch(c.env, items, user.id);
    return c.json({ expenses, expense: expenses[0] ?? null }, 201);
  }

  const validated = validateExpensePayload(body);
  await ensureHouseholdMember(c.env, validated.householdId!, user.id);

  const expense = await expenseModel.createExpense(c.env, {
    householdId: validated.householdId!,
    amount: validated.amount!,
    description: validated.description!,
    date: validated.date!,
    categoryId: validated.categoryId,
    createdBy: user.id,
    contributors: validated.contributors,
  });

  return c.json({ expense }, 201);
});

router.put('/:id', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const existing = await getAuthorizedExpense(c.env, id, user.id);
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;

  const isBatch = Array.isArray(body?.expenses) || Array.isArray(body?.splits);

  if (isBatch) {
    const { items } = validateBatchExpensesPayload(body, {
      isUpdate: true,
      fallbackHouseholdId: existing.household_id as number,
    });

    const expenses = await expenseModel.splitUpdateExpense(c.env, id, items, user.id);
    if (!expenses) {
      throw new AppError('Expense not found', 404);
    }

    return c.json({ expenses, expense: expenses[0] ?? null });
  }

  const validated = validateExpensePayload(body, { isUpdate: true });
  const expense = await expenseModel.updateExpense(c.env, id, validated);
  if (!expense) {
    throw new AppError('Expense not found', 404);
  }

  return c.json({ expense });
});

router.delete('/:id', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  await getAuthorizedExpense(c.env, id, user.id);

  await expenseModel.deleteExpense(c.env, id);
  return c.json({ ok: true, id });
});

router.post('/:id/contributors', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const existing = await getAuthorizedExpense(c.env, id, user.id);

  const body = await c.req.json().catch(() => null);
  const { user_id, amount } = validateContributorPayload(body);
  const targetMembership = await userModel.isHouseholdMember(
    c.env,
    existing.household_id as number,
    user_id
  );
  if (!targetMembership) {
    throw new AppError(
      'Target user must be a member of the expense household',
      400
    );
  }

  const contributor = await expenseModel.addContributor(c.env, id, user_id, amount);
  const updatedExpense = await expenseModel.findById(c.env, id);

  return c.json({ contributor, expense: updatedExpense }, 201);
});

router.delete('/:id/contributors/:userId', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const targetUserId = parsePositiveInt(c.req.param('userId'), 'userId');
  await getAuthorizedExpense(c.env, id, user.id);

  const removed = await expenseModel.removeContributor(c.env, id, targetUserId);
  if (!removed) {
    throw new AppError('Contributor not found', 404);
  }

  const updatedExpense = await expenseModel.findById(c.env, id);
  return c.json({ ok: true, expense: updatedExpense });
});

export default router;
