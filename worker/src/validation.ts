import { AppError } from './errors';

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const DATE_STRING_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_INVITE_ROLES = new Set(['admin', 'member']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertNoErrors(errors: string[]): void {
  if (errors.length > 0) {
    throw new AppError(errors.join('; '), 400, errors);
  }
}

export function parsePositiveInt(value: unknown, fieldName = 'value'): number {
  let parsed = NaN;

  if (typeof value === 'number') {
    if (Number.isInteger(value) && value > 0) {
      parsed = value;
    }
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isSafeInteger(num) && num > 0) {
        parsed = num;
      }
    }
  }

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new AppError(`${fieldName} must be a positive integer`, 400);
  }

  return parsed;
}

export function parseNonNegativeInt(value: unknown, fieldName: string): number {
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

export function parsePositiveAmount(value: unknown, fieldName = 'amount'): number {
  let num = NaN;

  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed !== '' && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      num = Number(trimmed);
    }
  }

  if (!Number.isFinite(num) || num <= 0) {
    throw new AppError(`${fieldName} must be a positive number`, 400);
  }

  const rounded = Math.round((num + Number.EPSILON) * 100) / 100;
  if (rounded <= 0) {
    throw new AppError(`${fieldName} must be greater than 0`, 400);
  }

  return rounded;
}

export function parseNonZeroAmount(value: unknown, fieldName = 'amount'): number {
  let num = NaN;

  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed !== '' && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      num = Number(trimmed);
    }
  }

  if (!Number.isFinite(num) || num === 0) {
    throw new AppError(`${fieldName} must be a non-zero number`, 400);
  }

  const sign = num < 0 ? -1 : 1;
  const absRounded = Math.round((Math.abs(num) + Number.EPSILON) * 100) / 100;
  if (absRounded <= 0) {
    throw new AppError(`${fieldName} must not be 0`, 400);
  }

  return sign * absRounded;
}

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_STRING_REGEX.test(value)) {
    return false;
  }

  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_REGEX.test(value);
}

export function isValidEmail(value: unknown): value is string {
  return typeof value === 'string' && EMAIL_REGEX.test(value.trim());
}

export interface NormalizedContributor {
  user_id: number;
  amount: number;
}

export interface NormalizedExpense {
  householdId?: number;
  amount?: number;
  description?: string;
  date?: string;
  categoryId?: number | null;
  contributors?: NormalizedContributor[];
}

function validateContributorsList(
  contributors: unknown,
  errors: string[]
): NormalizedContributor[] | undefined {
  if (!Array.isArray(contributors)) {
    errors.push('contributors must be an array');
    return undefined;
  }

  const normalized: NormalizedContributor[] = [];
  const seenUserIds = new Set<number>();

  contributors.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      errors.push(`contributors[${index}] must be an object`);
      return;
    }

    let userId: number | undefined;
    let amount: number | undefined;

    try {
      userId = parsePositiveInt(entry.user_id, `contributors[${index}].user_id`);
      if (seenUserIds.has(userId)) {
        errors.push(`Duplicate contributor user_id: ${userId}`);
      } else {
        seenUserIds.add(userId);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    try {
      amount = parseNonZeroAmount(entry.amount, `contributors[${index}].amount`);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    if (userId !== undefined && amount !== undefined) {
      normalized.push({ user_id: userId, amount });
    }
  });

  return normalized;
}

export function validateExpensePayload(
  body: unknown,
  { isUpdate = false }: { isUpdate?: boolean } = {}
): NormalizedExpense {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors: string[] = [];
  const normalized: NormalizedExpense = {};

  if (
    !isUpdate &&
    (body.householdId === undefined || body.householdId === null || body.householdId === '')
  ) {
    errors.push('householdId is required');
  } else if (body.householdId !== undefined) {
    try {
      normalized.householdId = parsePositiveInt(body.householdId, 'householdId');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (
    !isUpdate &&
    (body.amount === undefined || body.amount === null || body.amount === '')
  ) {
    errors.push('amount is required');
  } else if (body.amount !== undefined) {
    try {
      normalized.amount = parseNonZeroAmount(body.amount, 'amount');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (!isUpdate && (body.description === undefined || body.description === null)) {
    errors.push('description is required');
  } else if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.trim() === '') {
      errors.push('description must be a non-empty string');
    } else {
      normalized.description = body.description.trim();
    }
  }

  if (
    !isUpdate &&
    (body.date === undefined || body.date === null || body.date === '')
  ) {
    errors.push('date is required');
  } else if (body.date !== undefined) {
    if (!isValidDateString(body.date)) {
      errors.push('date must be a valid YYYY-MM-DD date');
    } else {
      normalized.date = body.date;
    }
  }

  if (body.categoryId !== undefined) {
    if (body.categoryId === null || body.categoryId === '') {
      normalized.categoryId = null;
    } else {
      try {
        normalized.categoryId = parsePositiveInt(body.categoryId, 'categoryId');
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  } else if (!isUpdate) {
    normalized.categoryId = null;
  }

  if (body.contributors !== undefined) {
    normalized.contributors = validateContributorsList(body.contributors, errors);
  }

  if (
    normalized.amount !== undefined &&
    Array.isArray(normalized.contributors) &&
    normalized.contributors.length > 0
  ) {
    const expectedSign = Math.sign(normalized.amount);
    const hasMismatch = normalized.contributors.some(
      (c) => Math.sign(c.amount) !== expectedSign
    );
    if (hasMismatch) {
      errors.push(
        expectedSign < 0
          ? 'All contributor amounts must be negative for a refund'
          : 'All contributor amounts must be positive for an expense'
      );
    }
  }

  assertNoErrors(errors);
  return normalized;
}

export function validateContributorPayload(body: unknown): NormalizedContributor {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors: string[] = [];
  let userId: number | undefined;
  let amount: number | undefined;

  try {
    userId = parsePositiveInt(body.user_id, 'user_id');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  try {
    amount = parseNonZeroAmount(body.amount, 'amount');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  assertNoErrors(errors);
  return { user_id: userId!, amount: amount! };
}

export function validateCategoryPayload(
  body: unknown,
  { isUpdate = false }: { isUpdate?: boolean } = {}
): {
  name?: string;
  color?: string;
  icon?: string | null;
  householdId?: number;
  budget?: number | null;
} {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors: string[] = [];
  const normalized: {
    name?: string;
    color?: string;
    icon?: string | null;
    householdId?: number;
    budget?: number | null;
  } = {};

  if (!isUpdate && (body.name === undefined || body.name === null)) {
    errors.push('name is required');
  } else if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim() === '') {
      errors.push('name must be a non-empty string');
    } else {
      normalized.name = body.name.trim();
    }
  }

  if (body.color !== undefined) {
    if (!isValidHexColor(body.color)) {
      errors.push('color must be a valid 6-digit hex color (e.g. #FF5733)');
    } else {
      normalized.color = body.color;
    }
  }

  if (body.icon !== undefined) {
    if (body.icon === null) {
      normalized.icon = null;
    } else if (typeof body.icon !== 'string') {
      errors.push('icon must be a string');
    } else {
      const trimmedIcon = body.icon.trim();
      normalized.icon = trimmedIcon.length > 0 ? trimmedIcon : null;
    }
  }

  const rawHouseholdId = body.householdId ?? body.household_id;
  if (rawHouseholdId !== undefined && rawHouseholdId !== null && rawHouseholdId !== '') {
    try {
      normalized.householdId = parsePositiveInt(rawHouseholdId, 'householdId');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (body.budget !== undefined) {
    if (body.budget === null || body.budget === '') {
      normalized.budget = null;
    } else {
      try {
        normalized.budget = parsePositiveAmount(body.budget, 'budget');
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  assertNoErrors(errors);
  return normalized;
}

export function validateBudgetPayload(body: unknown): {
  householdId?: number;
  amount: number | null;
} {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors: string[] = [];
  const normalized: { householdId?: number; amount: number | null } = {
    amount: null,
  };

  const rawHouseholdId = body.householdId ?? body.household_id;
  if (rawHouseholdId !== undefined && rawHouseholdId !== null && rawHouseholdId !== '') {
    try {
      normalized.householdId = parsePositiveInt(rawHouseholdId, 'householdId');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  const rawAmount = body.amount !== undefined ? body.amount : body.budget;
  if (rawAmount === undefined) {
    errors.push('amount is required (number or null to clear)');
  } else if (rawAmount === null || rawAmount === '' || Number(rawAmount) === 0) {
    normalized.amount = null;
  } else {
    try {
      normalized.amount = parsePositiveAmount(rawAmount, 'amount');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  assertNoErrors(errors);
  return normalized;
}

export function validateInvitePayload(body: unknown): {
  email: string;
  role: 'admin' | 'member';
} {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors: string[] = [];
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role === undefined ? 'member' : body.role;

  if (!isValidEmail(email)) {
    errors.push('email must be a valid email address');
  }

  if (typeof role !== 'string' || !VALID_INVITE_ROLES.has(role)) {
    errors.push("role must be either 'admin' or 'member'");
  }

  assertNoErrors(errors);
  return { email, role: role as 'admin' | 'member' };
}

export function validateBatchExpensesPayload(
  body: unknown,
  {
    isUpdate = false,
    fallbackHouseholdId,
  }: { isUpdate?: boolean; fallbackHouseholdId?: number | string } = {}
): { householdId?: number; items: NormalizedExpense[] } {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const rawItems = Array.isArray(body.expenses)
    ? body.expenses
    : Array.isArray(body.splits)
    ? body.splits
    : null;

  if (!rawItems || rawItems.length === 0) {
    throw new AppError('expenses must be a non-empty array', 400);
  }
  if (rawItems.length > 20) {
    throw new AppError('Cannot split into more than 20 expenses at once', 400);
  }

  const topHouseholdId = body.householdId ?? body.household_id ?? fallbackHouseholdId;
  const normalizedItems: NormalizedExpense[] = [];
  const errors: string[] = [];

  rawItems.forEach((rawItem, index) => {
    if (!isPlainObject(rawItem)) {
      errors.push(`expenses[${index}] must be an object`);
      return;
    }

    const merged = {
      householdId: rawItem.householdId ?? rawItem.household_id ?? topHouseholdId,
      amount: rawItem.amount,
      description: rawItem.description ?? body.description,
      date: rawItem.date ?? body.date,
      categoryId:
        rawItem.categoryId !== undefined ? rawItem.categoryId : rawItem.category_id,
      ...(rawItem.contributors !== undefined
        ? { contributors: rawItem.contributors }
        : {}),
    };

    try {
      const validated = validateExpensePayload(merged, { isUpdate: false });
      normalizedItems.push(validated);
    } catch (err) {
      errors.push(
        `expenses[${index}]: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });

  if (!isUpdate && topHouseholdId !== undefined) {
    parsePositiveInt(topHouseholdId, 'householdId');
  }

  assertNoErrors(errors);
  return {
    householdId: normalizedItems[0]?.householdId,
    items: normalizedItems,
  };
}
