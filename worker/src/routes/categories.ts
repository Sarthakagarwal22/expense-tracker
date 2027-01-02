import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { AppError } from '../errors';
import * as categoryModel from '../models/categoryModel';
import * as userModel from '../models/userModel';
import {
  isValidDateString,
  parsePositiveInt,
  validateBudgetPayload,
  validateCategoryPayload,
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

function parseOptionalDate(value: string | undefined, fieldName: string): string | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  if (!isValidDateString(value)) {
    throw new AppError(`${fieldName} must be a valid YYYY-MM-DD date`, 400);
  }
  return value;
}

async function getHouseholdCategoryOrThrow(
  env: WorkerBindings,
  rawId: number | string,
  userId: number | string,
  action: 'modify' | 'delete'
) {
  const id = parsePositiveInt(rawId, 'id');
  const category = await categoryModel.findById(env, id);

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
    await ensureHouseholdMember(env, category.household_id, userId);
  } else if (String(category.created_by) !== String(userId)) {
    throw new AppError(`You do not have permission to ${action} this category`, 403);
  }

  return { id, category };
}

async function resolveHouseholdId(
  env: WorkerBindings,
  rawHouseholdId: unknown,
  userId: number | string
): Promise<number | null> {
  if (rawHouseholdId !== undefined && rawHouseholdId !== null && rawHouseholdId !== '') {
    const householdId = parsePositiveInt(rawHouseholdId, 'household_id');
    await ensureHouseholdMember(env, householdId, userId);
    return householdId;
  }

  const households = await userModel.getUserHouseholds(env, userId);
  return households.length > 0 ? households[0].id : null;
}

router.get('/', async (c) => {
  const user = c.get('user');
  const householdId = await resolveHouseholdId(
    c.env,
    c.req.query('household_id') ?? c.req.query('householdId'),
    user.id
  );
  const startDate = parseOptionalDate(c.req.query('startDate'), 'startDate');
  const endDate = parseOptionalDate(c.req.query('endDate'), 'endDate');
  const categories = await categoryModel.listCategories(c.env, householdId, {
    startDate,
    endDate,
  });
  return c.json({ categories });
});

router.post('/', async (c) => {
  const user = c.get('user');
  const body = await c.req.json().catch(() => null);
  const validated = validateCategoryPayload(body);
  const householdId = await resolveHouseholdId(c.env, validated.householdId, user.id);

  if (householdId === null) {
    throw new AppError('Create or join a household before adding categories', 400);
  }

  const category = await categoryModel.createCategory(c.env, {
    name: validated.name!,
    color: validated.color,
    icon: validated.icon,
    householdId,
    createdBy: user.id,
    budget: validated.budget,
  });
  return c.json({ category }, 201);
});

router.put('/:id/budget', async (c) => {
  const user = c.get('user');
  const categoryId = parsePositiveInt(c.req.param('id'), 'id');
  const existing = await categoryModel.findById(c.env, categoryId);
  if (!existing) {
    throw new AppError('Category not found', 404);
  }

  const body = await c.req.json().catch(() => null);
  const validated = validateBudgetPayload(body);
  const householdId = await resolveHouseholdId(
    c.env,
    validated.householdId ?? existing.household_id,
    user.id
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

  await categoryModel.upsertCategoryBudget(c.env, {
    householdId,
    categoryId,
    amount: validated.amount,
    userId: user.id,
  });

  const updated = await categoryModel.findByIdForHousehold(
    c.env,
    categoryId,
    householdId
  );
  return c.json({ category: updated });
});

router.put('/:id', async (c) => {
  const user = c.get('user');
  const id = parsePositiveInt(c.req.param('id'), 'id');
  const existing = await categoryModel.findById(c.env, id);
  if (!existing) {
    throw new AppError('Category not found', 404);
  }

  const body = await c.req.json().catch(() => null);
  const validated = validateCategoryPayload(body, { isUpdate: true });
  const hasMetaChange =
    validated.name !== undefined ||
    validated.color !== undefined ||
    validated.icon !== undefined;

  if (existing.is_default || (existing.household_id === null && existing.created_by === null)) {
    if (hasMetaChange) {
      throw new AppError(
        'Default categories cannot be modified (only their budget can be set)',
        403
      );
    }
    const householdId = await resolveHouseholdId(c.env, validated.householdId, user.id);
    if (householdId === null) {
      throw new AppError('Create or join a household before setting budgets', 400);
    }
    if (validated.budget !== undefined) {
      await categoryModel.upsertCategoryBudget(c.env, {
        householdId,
        categoryId: id,
        amount: validated.budget,
        userId: user.id,
      });
    }
    const updated = await categoryModel.findByIdForHousehold(c.env, id, householdId);
    return c.json({ category: updated });
  }

  await getHouseholdCategoryOrThrow(c.env, id, user.id, 'modify');
  if (hasMetaChange) {
    await categoryModel.updateCategory(c.env, id, {
      name: validated.name,
      color: validated.color,
      icon: validated.icon,
    });
  }

  const householdId =
    existing.household_id ??
    (await resolveHouseholdId(c.env, validated.householdId, user.id));
  if (householdId !== null && validated.budget !== undefined) {
    await categoryModel.upsertCategoryBudget(c.env, {
      householdId,
      categoryId: id,
      amount: validated.budget,
      userId: user.id,
    });
  }

  const category = householdId
    ? await categoryModel.findByIdForHousehold(c.env, id, householdId)
    : await categoryModel.findById(c.env, id);
  return c.json({ category });
});

router.delete('/:id', async (c) => {
  const user = c.get('user');
  const { id, category } = await getHouseholdCategoryOrThrow(
    c.env,
    c.req.param('id'),
    user.id,
    'delete'
  );

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const rawReassign =
    c.req.query('reassignTo') ??
    c.req.query('reassign_to') ??
    body?.reassignTo ??
    body?.reassign_to;

  let reassignTo: number | null = null;
  if (rawReassign !== undefined && rawReassign !== null && rawReassign !== '') {
    reassignTo = parsePositiveInt(rawReassign, 'reassignTo');
    if (Number(reassignTo) === Number(id)) {
      throw new AppError('Cannot reassign expenses to the category being deleted', 400);
    }
    const targetCategory = await categoryModel.findById(c.env, reassignTo);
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
    const { reassignedCount } = await categoryModel.deleteCategoryWithReassign(c.env, id, {
      householdId: category.household_id,
      reassignTo,
    });
    return c.json({ ok: true, id, reassignedCount, reassignTo });
  }

  await categoryModel.deleteCategory(c.env, id);
  return c.json({ ok: true, id, reassignedCount: 0, reassignTo: null });
});

export default router;
