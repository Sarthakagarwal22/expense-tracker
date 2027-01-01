const { AppError } = require('../middleware/errorHandler');

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const DATE_STRING_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_INVITE_ROLES = new Set(['admin', 'member']);

/**
 * Checks whether a value is a non-null plain object (not an array).
 */
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Throws a 400 AppError with details if any validation errors were collected.
 */
const assertNoErrors = (errors) => {
  if (errors.length > 0) {
    throw new AppError(errors.join('; '), 400, errors);
  }
};

/**
 * Parses a positive integer from a number or numeric string.
 */
const parsePositiveInt = (value, fieldName = 'value') => {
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
};

/**
 * Parses a positive monetary amount and rounds it to 2 decimal places.
 */
const parsePositiveAmount = (value, fieldName = 'amount') => {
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
};

/**
 * Parses a non-zero monetary amount (positive for expenses, negative for refunds)
 * and rounds it to 2 decimal places.
 */
const parseNonZeroAmount = (value, fieldName = 'amount') => {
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
};

/**
 * Checks whether a string matches YYYY-MM-DD and represents a real calendar date.
 */
const isValidDateString = (value) => {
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
};

/**
 * Checks whether a string is a 6-digit hex color (e.g. #1a2b3c).
 */
const isValidHexColor = (value) =>
  typeof value === 'string' && HEX_COLOR_REGEX.test(value);

/**
 * Performs a basic email format check.
 */
const isValidEmail = (value) =>
  typeof value === 'string' && EMAIL_REGEX.test(value.trim());

/**
 * Validates and normalizes an array of expense contributors, rejecting duplicate user_id entries.
 */
const validateContributorsList = (contributors, errors) => {
  if (!Array.isArray(contributors)) {
    errors.push('contributors must be an array');
    return undefined;
  }

  const normalized = [];
  const seenUserIds = new Set();

  contributors.forEach((entry, index) => {
    if (!isPlainObject(entry)) {
      errors.push(`contributors[${index}] must be an object`);
      return;
    }

    let userId;
    let amount;

    try {
      userId = parsePositiveInt(entry.user_id, `contributors[${index}].user_id`);
      if (seenUserIds.has(userId)) {
        errors.push(`Duplicate contributor user_id: ${userId}`);
      } else {
        seenUserIds.add(userId);
      }
    } catch (err) {
      errors.push(err.message);
    }

    try {
      amount = parseNonZeroAmount(entry.amount, `contributors[${index}].amount`);
    } catch (err) {
      errors.push(err.message);
    }

    if (userId !== undefined && amount !== undefined) {
      normalized.push({ user_id: userId, amount });
    }
  });

  return normalized;
};

/**
 * Validates and normalizes an expense create or update payload.
 */
const validateExpensePayload = (body, { isUpdate = false } = {}) => {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors = [];
  const normalized = {};

  if (!isUpdate && (body.householdId === undefined || body.householdId === null || body.householdId === '')) {
    errors.push('householdId is required');
  } else if (body.householdId !== undefined) {
    try {
      normalized.householdId = parsePositiveInt(body.householdId, 'householdId');
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (!isUpdate && (body.amount === undefined || body.amount === null || body.amount === '')) {
    errors.push('amount is required');
  } else if (body.amount !== undefined) {
    try {
      normalized.amount = parseNonZeroAmount(body.amount, 'amount');
    } catch (err) {
      errors.push(err.message);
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

  if (!isUpdate && (body.date === undefined || body.date === null || body.date === '')) {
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
        errors.push(err.message);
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
};

/**
 * Validates and normalizes a single expense contributor payload.
 */
const validateContributorPayload = (body) => {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors = [];
  let userId;
  let amount;

  try {
    userId = parsePositiveInt(body.user_id, 'user_id');
  } catch (err) {
    errors.push(err.message);
  }

  try {
    amount = parseNonZeroAmount(body.amount, 'amount');
  } catch (err) {
    errors.push(err.message);
  }

  assertNoErrors(errors);
  return { user_id: userId, amount };
};

/**
 * Validates and normalizes a category create or update payload.
 */
const validateCategoryPayload = (body, { isUpdate = false } = {}) => {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors = [];
  const normalized = {};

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
      errors.push(err.message);
    }
  }

  if (body.budget !== undefined) {
    if (body.budget === null || body.budget === '') {
      normalized.budget = null;
    } else {
      try {
        normalized.budget = parsePositiveAmount(body.budget, 'budget');
      } catch (err) {
        errors.push(err.message);
      }
    }
  }

  assertNoErrors(errors);
  return normalized;
};

/**
 * Validates and normalizes a category budget update payload.
 * Passing amount as null or empty string clears the budget.
 */
const validateBudgetPayload = (body) => {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors = [];
  const normalized = {};

  const rawHouseholdId = body.householdId ?? body.household_id;
  if (rawHouseholdId !== undefined && rawHouseholdId !== null && rawHouseholdId !== '') {
    try {
      normalized.householdId = parsePositiveInt(rawHouseholdId, 'householdId');
    } catch (err) {
      errors.push(err.message);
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
      errors.push(err.message);
    }
  }

  assertNoErrors(errors);
  return normalized;
};

/**
 * Validates and normalizes a household invitation payload.
 */
const validateInvitePayload = (body) => {
  if (!isPlainObject(body)) {
    throw new AppError('Request body must be a JSON object', 400, [
      'Request body must be a JSON object',
    ]);
  }

  const errors = [];
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = body.role === undefined ? 'member' : body.role;

  if (!isValidEmail(email)) {
    errors.push('email must be a valid email address');
  }

  if (typeof role !== 'string' || !VALID_INVITE_ROLES.has(role)) {
    errors.push("role must be either 'admin' or 'member'");
  }

  assertNoErrors(errors);
  return { email, role };
};

/**
 * Validates a batch create or split-update expense payload ({ householdId?, date?, description?, expenses: [...] }).
 */
const validateBatchExpensesPayload = (body, { isUpdate = false, fallbackHouseholdId } = {}) => {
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
  const normalizedItems = [];
  const errors = [];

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
      categoryId: rawItem.categoryId !== undefined ? rawItem.categoryId : rawItem.category_id,
      ...(rawItem.contributors !== undefined ? { contributors: rawItem.contributors } : {}),
    };

    try {
      const validated = validateExpensePayload(merged, { isUpdate: false });
      normalizedItems.push(validated);
    } catch (err) {
      errors.push(`expenses[${index}]: ${err.message}`);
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
};

module.exports = {
  parsePositiveInt,
  parsePositiveAmount,
  parseNonZeroAmount,
  isValidDateString,
  isValidHexColor,
  isValidEmail,
  validateExpensePayload,
  validateBatchExpensesPayload,
  validateContributorPayload,
  validateCategoryPayload,
  validateBudgetPayload,
  validateInvitePayload,
};
