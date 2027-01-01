const express = require('express');
const expenseModel = require('../models/expenseModel');
const userModel = require('../models/userModel');
const { requireAuth } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const {
  parsePositiveInt,
  isValidDateString,
  validateExpensePayload,
  validateBatchExpensesPayload,
  validateContributorPayload,
} = require('../services/validation');

const router = express.Router();

router.use(requireAuth);

/**
 * Verifies that a user belongs to the specified household, throwing 403 otherwise.
 * @param {number|string} householdId
 * @param {number|string} userId
 */
async function ensureHouseholdMember(householdId, userId) {
  const membership = await userModel.isHouseholdMember(householdId, userId);
  if (!membership) {
    throw new AppError('You are not a member of this household', 403);
  }
  return membership;
}

/**
 * Fetches an expense by ID (404 if missing) and verifies caller membership (403 if not).
 * @param {number|string} expenseId
 * @param {number|string} userId
 */
async function getAuthorizedExpense(expenseId, userId) {
  const expense = await expenseModel.findById(expenseId);
  if (!expense) {
    throw new AppError('Expense not found', 404);
  }
  await ensureHouseholdMember(expense.household_id, userId);
  return expense;
}

/**
 * Parses a non-negative integer query parameter (allowing 0).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {number}
 */
function parseNonNegativeInt(value, fieldName) {
  const trimmed = typeof value === 'string' ? value.trim() : String(value);
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(`${fieldName} must be a non-negative integer`, 400);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new AppError(`${fieldName} must be a non-negative integer`, 400);
  }
  return parsed;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const {
      household_id: rawHouseholdId,
      startDate,
      endDate,
      category_id: rawCategoryId,
      search,
      limit: rawLimit,
      offset: rawOffset,
    } = req.query;

    let householdId;
    if (rawHouseholdId !== undefined && rawHouseholdId !== '') {
      householdId = parsePositiveInt(rawHouseholdId, 'household_id');
      await ensureHouseholdMember(householdId, req.user.id);
    } else {
      const households = await userModel.getUserHouseholds(req.user.id);
      if (!households || households.length === 0) {
        return res.json({ expenses: [] });
      }
      householdId = households[0].id;
    }

    let parsedStartDate;
    if (startDate !== undefined && startDate !== '') {
      if (!isValidDateString(startDate)) {
        throw new AppError('startDate must be a valid YYYY-MM-DD date', 400);
      }
      parsedStartDate = startDate;
    }

    let parsedEndDate;
    if (endDate !== undefined && endDate !== '') {
      if (!isValidDateString(endDate)) {
        throw new AppError('endDate must be a valid YYYY-MM-DD date', 400);
      }
      parsedEndDate = endDate;
    }

    let categoryId;
    if (rawCategoryId !== undefined && rawCategoryId !== '') {
      categoryId = parsePositiveInt(rawCategoryId, 'category_id');
    }

    const parsedSearch =
      typeof search === 'string' && search.trim() !== '' ? search.trim() : undefined;

    let limit;
    if (rawLimit !== undefined && rawLimit !== '') {
      limit = parsePositiveInt(rawLimit, 'limit');
    }

    let offset;
    if (rawOffset !== undefined && rawOffset !== '') {
      offset = parseNonNegativeInt(rawOffset, 'offset');
    }

    const effectiveLimit = limit !== undefined ? Math.min(limit, 100) : 20;
    const effectiveOffset = offset !== undefined ? offset : 0;

    const filterOptions = {
      householdId,
      startDate: parsedStartDate,
      endDate: parsedEndDate,
      categoryId,
      search: parsedSearch,
    };

    const [expenses, total] = await Promise.all([
      expenseModel.listExpenses({
        ...filterOptions,
        limit: effectiveLimit,
        offset: effectiveOffset,
      }),
      expenseModel.countExpenses(filterOptions),
    ]);

    res.json({
      expenses,
      pagination: {
        total,
        limit: effectiveLimit,
        offset: effectiveOffset,
        hasMore: effectiveOffset + expenses.length < total,
      },
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const expense = await getAuthorizedExpense(id, req.user.id);
    res.json({ expense });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const isBatch =
      Array.isArray(req.body?.expenses) || Array.isArray(req.body?.splits);

    if (isBatch) {
      const { items } = validateBatchExpensesPayload(req.body, { isUpdate: false });
      const uniqueHouseholdIds = new Set(items.map((i) => String(i.householdId)));
      for (const hid of uniqueHouseholdIds) {
        await ensureHouseholdMember(hid, req.user.id);
      }

      const expenses = await expenseModel.createExpensesBatch(items, req.user.id);
      return res.status(201).json({
        expenses,
        expense: expenses[0] ?? null,
      });
    }

    const validated = validateExpensePayload(req.body);
    await ensureHouseholdMember(validated.householdId, req.user.id);

    const expense = await expenseModel.createExpense({
      ...validated,
      createdBy: req.user.id,
    });

    res.status(201).json({ expense });
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const existing = await getAuthorizedExpense(id, req.user.id);

    const isBatch =
      Array.isArray(req.body?.expenses) || Array.isArray(req.body?.splits);

    if (isBatch) {
      const { items } = validateBatchExpensesPayload(req.body, {
        isUpdate: true,
        fallbackHouseholdId: existing.household_id,
      });

      const expenses = await expenseModel.splitUpdateExpense(
        id,
        items,
        req.user.id
      );
      if (!expenses) {
        throw new AppError('Expense not found', 404);
      }

      return res.json({
        expenses,
        expense: expenses[0] ?? null,
      });
    }

    const validated = validateExpensePayload(req.body, { isUpdate: true });
    const expense = await expenseModel.updateExpense(id, validated);
    if (!expense) {
      throw new AppError('Expense not found', 404);
    }

    res.json({ expense });
  })
);

router.post(
  '/bulk-delete',
  asyncHandler(async (req, res) => {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      throw new AppError('ids must be a non-empty array of expense IDs', 400);
    }
    if (rawIds.length > 100) {
      throw new AppError('Cannot delete more than 100 expenses at once', 400);
    }

    const parsedIds = rawIds.map((rawId) => parsePositiveInt(rawId, 'id'));
    const result = await expenseModel.deleteExpensesBatch(parsedIds, req.user.id);
    res.json({ ok: true, ...result });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    await getAuthorizedExpense(id, req.user.id);

    await expenseModel.deleteExpense(id);
    res.json({ ok: true, id });
  })
);

router.post(
  '/:id/contributors',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const existing = await getAuthorizedExpense(id, req.user.id);

    const { user_id, amount } = validateContributorPayload(req.body);
    const targetMembership = await userModel.isHouseholdMember(
      existing.household_id,
      user_id
    );
    if (!targetMembership) {
      throw new AppError(
        'Target user must be a member of the expense household',
        400
      );
    }

    const contributor = await expenseModel.addContributor(id, user_id, amount);
    const updatedExpense = await expenseModel.findById(id);

    res.status(201).json({ contributor, expense: updatedExpense });
  })
);

router.delete(
  '/:id/contributors/:userId',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const targetUserId = parsePositiveInt(req.params.userId, 'userId');
    await getAuthorizedExpense(id, req.user.id);

    const removed = await expenseModel.removeContributor(id, targetUserId);
    if (!removed) {
      throw new AppError('Contributor not found', 404);
    }

    const updatedExpense = await expenseModel.findById(id);
    res.json({ ok: true, expense: updatedExpense });
  })
);

module.exports = router;
