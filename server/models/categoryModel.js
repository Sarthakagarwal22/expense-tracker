const { getClient, query } = require('../config/database');
const { getCurrentSalaryMonthRange } = require('../services/salaryMonth');

const CATEGORY_COLUMNS =
  'id, name, color, icon, household_id, created_by, created_at, (household_id IS NULL AND created_by IS NULL) AS is_default';

/**
 * Formats a raw category row ensuring numeric fields are proper JS numbers.
 * @param {object} row
 * @returns {object}
 */
function formatCategoryRow(row) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    household_id: row.household_id,
    created_by: row.created_by,
    created_at: row.created_at,
    is_default: Boolean(row.is_default ?? (row.household_id === null && row.created_by === null)),
    budget:
      row.budget !== undefined && row.budget !== null ? Number(row.budget) : null,
    spent: row.spent !== undefined ? Number(row.spent || 0) : 0,
    expense_count:
      row.expense_count !== undefined ? Number(row.expense_count || 0) : 0,
  };
}

/**
 * List global default categories and, when householdId is provided, custom categories
 * for that household along with budget amount, spent amount for the window, and total
 * expense count (used for reassignment on delete).
 * @param {number|string|null} [householdId]
 * @param {{ startDate?: string, endDate?: string }} [options]
 * @returns {Promise<Array<object>>}
 */
async function listCategories(householdId, { startDate, endDate } = {}) {
  if (householdId !== undefined && householdId !== null) {
    const defaultRange = getCurrentSalaryMonthRange();
    const { rows } = await query(
      `WITH spend_window AS (
         SELECT
           e.category_id,
           COALESCE(SUM(e.amount), 0)::float AS spent
         FROM expenses e
         WHERE e.household_id = $1
           AND e.date >= $2::date
           AND e.date <= $3::date
         GROUP BY e.category_id
       ),
       total_counts AS (
         SELECT
           e.category_id,
           COUNT(e.id)::int AS expense_count
         FROM expenses e
         WHERE e.household_id = $1
         GROUP BY e.category_id
       )
       SELECT
         c.id,
         c.name,
         c.color,
         c.icon,
         c.household_id,
         c.created_by,
         c.created_at,
         (c.household_id IS NULL AND c.created_by IS NULL) AS is_default,
         cb.amount::float AS budget,
         COALESCE(sw.spent, 0)::float AS spent,
         COALESCE(tc.expense_count, 0)::int AS expense_count
       FROM categories c
       LEFT JOIN category_budgets cb
         ON cb.category_id = c.id AND cb.household_id = $1
       LEFT JOIN spend_window sw
         ON sw.category_id = c.id
       LEFT JOIN total_counts tc
         ON tc.category_id = c.id
       WHERE (c.household_id IS NULL AND c.created_by IS NULL)
          OR c.household_id = $1
       ORDER BY c.household_id NULLS FIRST, c.name ASC`,
      [householdId, startDate || defaultRange.startDate, endDate || defaultRange.endDate]
    );
    return rows.map(formatCategoryRow);
  }

  const { rows } = await query(
    `SELECT ${CATEGORY_COLUMNS}
     FROM categories
     WHERE household_id IS NULL AND created_by IS NULL
     ORDER BY name ASC`
  );
  return rows.map(formatCategoryRow);
}

/**
 * Find a category by ID.
 * @param {number|string} id
 * @returns {Promise<object|null>}
 */
async function findById(id) {
  const { rows } = await query(
    `SELECT ${CATEGORY_COLUMNS}
     FROM categories
     WHERE id = $1`,
    [id]
  );
  return rows[0] ? formatCategoryRow(rows[0]) : null;
}

/**
 * Find a category by ID enriched with a household's budget/spend metadata.
 * @param {number|string} id
 * @param {number|string} householdId
 * @returns {Promise<object|null>}
 */
async function findByIdForHousehold(id, householdId) {
  const categories = await listCategories(householdId);
  return categories.find((c) => Number(c.id) === Number(id)) || null;
}

/**
 * Create a new household-scoped category, optionally setting its monthly budget.
 * @param {{ name: string, color?: string, icon?: string, householdId?: number|string|null, createdBy?: number|string|null, budget?: number|null }} params
 * @returns {Promise<object>}
 */
async function createCategory({
  name,
  color,
  icon,
  householdId,
  createdBy,
  budget,
}) {
  const { rows } = await query(
    `INSERT INTO categories (name, color, icon, household_id, created_by)
     VALUES ($1, COALESCE($2, '#6366f1'), COALESCE($3, '📦'), $4, $5)
     RETURNING ${CATEGORY_COLUMNS}`,
    [name, color ?? null, icon ?? null, householdId ?? null, createdBy ?? null]
  );
  const created = formatCategoryRow(rows[0]);

  if (householdId && budget !== undefined && budget !== null && Number(budget) > 0) {
    await upsertCategoryBudget({
      householdId,
      categoryId: created.id,
      amount: Number(budget),
      userId: createdBy ?? null,
    });
    created.budget = Number(budget);
  }

  return created;
}

/**
 * Update an existing category's provided fields.
 * @param {number|string} id
 * @param {{ name?: string, color?: string, icon?: string }} fields
 * @returns {Promise<object|null>}
 */
async function updateCategory(id, { name, color, icon } = {}) {
  const { rows } = await query(
    `UPDATE categories
     SET name = COALESCE($1, name),
         color = COALESCE($2, color),
         icon = COALESCE($3, icon)
     WHERE id = $4
     RETURNING ${CATEGORY_COLUMNS}`,
    [name ?? null, color ?? null, icon ?? null, id]
  );
  return rows[0] ? formatCategoryRow(rows[0]) : null;
}

/**
 * Set, update, or clear (when amount is null) a household's monthly budget for a category.
 * @param {{ householdId: number|string, categoryId: number|string, amount: number|null, userId?: number|string|null }} params
 * @returns {Promise<{ amount: number|null }>}
 */
async function upsertCategoryBudget({ householdId, categoryId, amount, userId }) {
  if (amount === null) {
    await query(
      `DELETE FROM category_budgets
       WHERE household_id = $1 AND category_id = $2`,
      [householdId, categoryId]
    );
    return { amount: null };
  }

  const { rows } = await query(
    `INSERT INTO category_budgets (household_id, category_id, amount, created_by, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (household_id, category_id)
     DO UPDATE SET
       amount = EXCLUDED.amount,
       updated_at = NOW()
     RETURNING amount::float AS amount`,
    [householdId, categoryId, amount, userId ?? null]
  );
  return { amount: rows[0] ? Number(rows[0].amount) : null };
}

/**
 * Delete a category by ID.
 * @param {number|string} id
 * @returns {Promise<object|null>}
 */
async function deleteCategory(id) {
  const { rows } = await query(
    `DELETE FROM categories
     WHERE id = $1
     RETURNING ${CATEGORY_COLUMNS}`,
    [id]
  );
  return rows[0] ? formatCategoryRow(rows[0]) : null;
}

/**
 * Atomically reassign expenses tagged to `id` to `reassignTo` (or NULL) and delete the category.
 * @param {number|string} id
 * @param {{ householdId: number|string, reassignTo?: number|null }} options
 * @returns {Promise<{ deleted: object|null, reassignedCount: number }>}
 */
async function deleteCategoryWithReassign(id, { householdId, reassignTo = null }) {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const updateRes = await client.query(
      `UPDATE expenses
       SET category_id = $1,
           updated_at = NOW()
       WHERE category_id = $2 AND household_id = $3`,
      [reassignTo ?? null, id, householdId]
    );

    const deleteRes = await client.query(
      `DELETE FROM categories
       WHERE id = $1
       RETURNING ${CATEGORY_COLUMNS}`,
      [id]
    );

    await client.query('COMMIT');
    return {
      deleted: deleteRes.rows[0] ? formatCategoryRow(deleteRes.rows[0]) : null,
      reassignedCount: updateRes.rowCount || 0,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listCategories,
  findById,
  findByIdForHousehold,
  createCategory,
  updateCategory,
  upsertCategoryBudget,
  deleteCategory,
  deleteCategoryWithReassign,
};
