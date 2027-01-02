import { query, withTransaction } from '../db';
import { getCurrentSalaryYearMonth, getSalaryMonthRange } from '../../../shared/salaryMonth';
import type { WorkerBindings } from '../types';

const CATEGORY_COLUMNS =
  'id, name, color, icon, household_id, created_by, created_at, (household_id IS NULL AND created_by IS NULL) AS is_default';

export interface CategoryRow {
  id: number;
  name: string;
  color: string;
  icon: string;
  household_id: number | null;
  created_by: number | null;
  created_at: string;
  is_default: boolean;
  budget: number | null;
  spent: number;
  expense_count: number;
}

function formatCategoryRow(row: Record<string, unknown>): CategoryRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    color: String(row.color),
    icon: String(row.icon),
    household_id: row.household_id !== null && row.household_id !== undefined ? Number(row.household_id) : null,
    created_by: row.created_by !== null && row.created_by !== undefined ? Number(row.created_by) : null,
    created_at: String(row.created_at),
    is_default: Boolean(
      row.is_default ?? (row.household_id === null && row.created_by === null)
    ),
    budget:
      row.budget !== undefined && row.budget !== null ? Number(row.budget) : null,
    spent: row.spent !== undefined ? Number(row.spent || 0) : 0,
    expense_count:
      row.expense_count !== undefined ? Number(row.expense_count || 0) : 0,
  };
}

export async function listCategories(
  env: WorkerBindings,
  householdId?: number | string | null,
  { startDate, endDate }: { startDate?: string; endDate?: string } = {}
): Promise<CategoryRow[]> {
  if (householdId !== undefined && householdId !== null) {
    const cur = getCurrentSalaryYearMonth();
    const defaultRange = getSalaryMonthRange(cur.year, cur.month);
    const { rows } = await query(
      env,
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
    env,
    `SELECT ${CATEGORY_COLUMNS}
     FROM categories
     WHERE household_id IS NULL AND created_by IS NULL
     ORDER BY name ASC`
  );
  return rows.map(formatCategoryRow);
}

export async function findById(
  env: WorkerBindings,
  id: number | string
): Promise<CategoryRow | null> {
  const { rows } = await query(
    env,
    `SELECT ${CATEGORY_COLUMNS}
     FROM categories
     WHERE id = $1`,
    [id]
  );
  return rows[0] ? formatCategoryRow(rows[0]) : null;
}

export async function findByIdForHousehold(
  env: WorkerBindings,
  id: number | string,
  householdId: number | string
): Promise<CategoryRow | null> {
  const categories = await listCategories(env, householdId);
  return categories.find((c) => Number(c.id) === Number(id)) || null;
}

export async function createCategory(
  env: WorkerBindings,
  {
    name,
    color,
    icon,
    householdId,
    createdBy,
    budget,
  }: {
    name: string;
    color?: string;
    icon?: string | null;
    householdId?: number | string | null;
    createdBy?: number | string | null;
    budget?: number | null;
  }
): Promise<CategoryRow> {
  const { rows } = await query(
    env,
    `INSERT INTO categories (name, color, icon, household_id, created_by)
     VALUES ($1, COALESCE($2, '#6366f1'), COALESCE($3, '📦'), $4, $5)
     RETURNING ${CATEGORY_COLUMNS}`,
    [name, color ?? null, icon ?? null, householdId ?? null, createdBy ?? null]
  );
  const created = formatCategoryRow(rows[0]);

  if (householdId && budget !== undefined && budget !== null && Number(budget) > 0) {
    await upsertCategoryBudget(env, {
      householdId,
      categoryId: created.id,
      amount: Number(budget),
      userId: createdBy ?? null,
    });
    created.budget = Number(budget);
  }

  return created;
}

export async function updateCategory(
  env: WorkerBindings,
  id: number | string,
  { name, color, icon }: { name?: string; color?: string; icon?: string | null } = {}
): Promise<CategoryRow | null> {
  const { rows } = await query(
    env,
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

export async function upsertCategoryBudget(
  env: WorkerBindings,
  {
    householdId,
    categoryId,
    amount,
    userId,
  }: {
    householdId: number | string;
    categoryId: number | string;
    amount: number | null;
    userId?: number | string | null;
  }
): Promise<{ amount: number | null }> {
  if (amount === null) {
    await query(
      env,
      `DELETE FROM category_budgets
       WHERE household_id = $1 AND category_id = $2`,
      [householdId, categoryId]
    );
    return { amount: null };
  }

  const { rows } = await query<{ amount: number }>(
    env,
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

export async function deleteCategory(
  env: WorkerBindings,
  id: number | string
): Promise<CategoryRow | null> {
  const { rows } = await query(
    env,
    `DELETE FROM categories
     WHERE id = $1
     RETURNING ${CATEGORY_COLUMNS}`,
    [id]
  );
  return rows[0] ? formatCategoryRow(rows[0]) : null;
}

export async function deleteCategoryWithReassign(
  env: WorkerBindings,
  id: number | string,
  {
    householdId,
    reassignTo = null,
  }: { householdId: number | string; reassignTo?: number | null }
): Promise<{ deleted: CategoryRow | null; reassignedCount: number }> {
  return withTransaction(env, async (client) => {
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

    return {
      deleted: deleteRes.rows[0] ? formatCategoryRow(deleteRes.rows[0]) : null,
      reassignedCount: updateRes.rowCount || 0,
    };
  });
}
