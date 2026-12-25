const express = require('express');
const categoryModel = require('../models/categoryModel');
const userModel = require('../models/userModel');
const { requireAuth } = require('../middleware/auth');
const { AppError, asyncHandler } = require('../middleware/errorHandler');
const {
  isValidDateString,
  parsePositiveInt,
  validateBudgetPayload,
  validateCategoryPayload,
} = require('../services/validation');

const router = express.Router();

router.use(requireAuth);

/**
 * Verifies that the authenticated user belongs to the specified household.
 */
async function ensureHouseholdMember(householdId, userId) {
  const membership = await userModel.isHouseholdMember(householdId, userId);
  if (!membership) {
    throw new AppError('You are not a member of this household', 403);
  }
  return membership;
}

/**
 * Parses an optional YYYY-MM-DD date string from query parameters.
 */
function parseOptionalDate(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (!isValidDateString(value)) {
    throw new AppError(`${fieldName} must be a valid YYYY-MM-DD date`, 400);
  }
  return value;
}

/**
 * Loads a category by ID and ensures it belongs to a household the caller is a member of.
 * Global default categories cannot be modified (name/color/icon) or deleted.
 */
async function getHouseholdCategoryOrThrow(rawId, userId, action) {
  const id = parsePositiveInt(rawId, 'id');
  const category = await categoryModel.findById(id);

  if (!category) {
    throw new AppError('Category not found', 404);
  }

  if (category.is_default || (category.household_id === null && category.created_by === null)) {
    throw new AppError(
      `Default categories cannot be ${action === 'modify' ? 'modified' : 'deleted'}`,
      403
    );
  }

  if (category.household_id !== null) {
    await ensureHouseholdMember(category.household_id, userId);
  } else if (String(category.created_by) !== String(userId)) {
    throw new AppError(`You do not have permission to ${action} this category`, 403);
  }

  return { id, category };
}

/**
 * Resolves the target household ID from query/body, falling back to the user's first household.
 */
async function resolveHouseholdId(rawHouseholdId, userId) {
  if (rawHouseholdId !== undefined && rawHouseholdId !== null && rawHouseholdId !== '') {
    const householdId = parsePositiveInt(rawHouseholdId, 'household_id');
    await ensureHouseholdMember(householdId, userId);
    return householdId;
  }

  const households = await userModel.getUserHouseholds(userId);
  return households.length > 0 ? households[0].id : null;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const householdId = await resolveHouseholdId(
      req.query.household_id ?? req.query.householdId,
      req.user.id
    );
    const startDate = parseOptionalDate(req.query.startDate, 'startDate');
    const endDate = parseOptionalDate(req.query.endDate, 'endDate');
    const categories = await categoryModel.listCategories(householdId, {
      startDate,
      endDate,
    });
    res.json({ categories });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const validated = validateCategoryPayload(req.body);
    const householdId = await resolveHouseholdId(validated.householdId, req.user.id);

    if (householdId === null) {
      throw new AppError('Create or join a household before adding categories', 400);
    }

    const category = await categoryModel.createCategory({
      name: validated.name,
      color: validated.color,
      icon: validated.icon,
      householdId,
      createdBy: req.user.id,
      budget: validated.budget,
    });
    res.status(201).json({ category });
  })
);

router.put(
  '/:id/budget',
  asyncHandler(async (req, res) => {
    const categoryId = parsePositiveInt(req.params.id, 'id');
    const existing = await categoryModel.findById(categoryId);
    if (!existing) {
      throw new AppError('Category not found', 404);
    }

    const validated = validateBudgetPayload(req.body);
    const householdId = await resolveHouseholdId(
      validated.householdId ?? existing.household_id,
      req.user.id
    );
    if (householdId === null) {
      throw new AppError('Create or join a household before setting budgets', 400);
    }

    if (
      !existing.is_default &&
      existing.household_id !== null &&
      Number(existing.household_id) !== Number(householdId)
    ) {
      throw new AppError('Category does not belong to this household', 403);
    }

    await categoryModel.upsertCategoryBudget({
      householdId,
      categoryId,
      amount: validated.amount,
      userId: req.user.id,
    });

    const updated = await categoryModel.findByIdForHousehold(categoryId, householdId);
    res.json({ category: updated });
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveInt(req.params.id, 'id');
    const existing = await categoryModel.findById(id);
    if (!existing) {
      throw new AppError('Category not found', 404);
    }

    const validated = validateCategoryPayload(req.body, { isUpdate: true });
    const hasMetaChange =
      validated.name !== undefined ||
      validated.color !== undefined ||
      validated.icon !== undefined;

    if (existing.is_default || (existing.household_id === null && existing.created_by === null)) {
      if (hasMetaChange) {
        throw new AppError('Default categories cannot be modified (only their budget can be set)', 403);
      }
      const householdId = await resolveHouseholdId(validated.householdId, req.user.id);
      if (householdId === null) {
        throw new AppError('Create or join a household before setting budgets', 400);
      }
      if (validated.budget !== undefined) {
        await categoryModel.upsertCategoryBudget({
          householdId,
          categoryId: id,
          amount: validated.budget,
          userId: req.user.id,
        });
      }
      const updated = await categoryModel.findByIdForHousehold(id, householdId);
      return res.json({ category: updated });
    }

    await getHouseholdCategoryOrThrow(id, req.user.id, 'modify');
    if (hasMetaChange) {
      await categoryModel.updateCategory(id, {
        name: validated.name,
        color: validated.color,
        icon: validated.icon,
      });
    }

    const householdId = existing.household_id ?? (await resolveHouseholdId(validated.householdId, req.user.id));
    if (householdId !== null && validated.budget !== undefined) {
      await categoryModel.upsertCategoryBudget({
        householdId,
        categoryId: id,
        amount: validated.budget,
        userId: req.user.id,
      });
    }

    const category = householdId
      ? await categoryModel.findByIdForHousehold(id, householdId)
      : await categoryModel.findById(id);
    res.json({ category });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id, category } = await getHouseholdCategoryOrThrow(req.params.id, req.user.id, 'delete');

    const rawReassign =
      req.query.reassignTo ??
      req.query.reassign_to ??
      req.body?.reassignTo ??
      req.body?.reassign_to;

    let reassignTo = null;
    if (rawReassign !== undefined && rawReassign !== null && rawReassign !== '') {
      reassignTo = parsePositiveInt(rawReassign, 'reassignTo');
      if (Number(reassignTo) === Number(id)) {
        throw new AppError('Cannot reassign expenses to the category being deleted', 400);
      }
      const targetCategory = await categoryModel.findById(reassignTo);
      if (!targetCategory) {
        throw new AppError('Target reassignment category not found', 404);
      }
      if (
        !targetCategory.is_default &&
        targetCategory.household_id !== null &&
        Number(targetCategory.household_id) !== Number(category.household_id)
      ) {
        throw new AppError('Target category does not belong to this household', 403);
      }
    }

    if (category.household_id !== null) {
      const { reassignedCount } = await categoryModel.deleteCategoryWithReassign(id, {
        householdId: category.household_id,
        reassignTo,
      });
      return res.json({ ok: true, id, reassignedCount, reassignTo });
    }

    await categoryModel.deleteCategory(id);
    res.json({ ok: true, id, reassignedCount: 0, reassignTo: null });
  })
);

module.exports = router;
