import type { PoolClient } from '@neondatabase/serverless';
import { query, withTransaction } from '../db';
import type { WorkerBindings } from '../types';
import type { NormalizedContributor, NormalizedExpense } from '../validation';

const EXPENSE_SELECT = `
  SELECT
    e.id,
    e.household_id,
    e.amount::float AS amount,
    e.description,
    e.date,
    e.category_id,
    c.name AS category_name,
    c.color AS category_color,
    c.icon AS category_icon,
    e.created_by,
    u.name AS created_by_name,
    e.created_at,
    e.updated_at,
    COALESCE(
      json_agg(
        json_build_object(
          'id', ec.id,
          'user_id', ec.user_id,
          'amount', ec.amount::float,
          'name', cu.name,
          'email', cu.email,
          'picture', cu.picture
        )
        ORDER BY ec.id ASC
      ) FILTER (WHERE ec.id IS NOT NULL),
      '[]'::json
    ) AS contributors
  FROM expenses e
  LEFT JOIN categories c ON c.id = e.category_id
  LEFT JOIN users u ON u.id = e.created_by
  LEFT JOIN expense_contributors ec ON ec.expense_id = e.id
  LEFT JOIN users cu ON cu.id = ec.user_id
`;

const EXPENSE_GROUP_BY = 'GROUP BY e.id, c.name, c.color, c.icon, u.name';

function formatExpenseRow(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const rawContributors = Array.isArray(row.contributors) ? row.contributors : [];
  const contributors = rawContributors.map((c) => {
    const entry = c as Record<string, unknown>;
    return {
      ...entry,
      amount: Number(entry.amount),
    };
  });

  return {
    ...row,
    amount: Number(row.amount),
    contributors,
  };
}

async function insertContributors(
  client: PoolClient,
  expenseId: number | string,
  contributors: Array<{ user_id?: number | string; userId?: number | string; amount: number }>
): Promise<void> {
  for (const contributor of contributors) {
    const userId = contributor.user_id ?? contributor.userId;
    await client.query(
      'INSERT INTO expense_contributors (expense_id, user_id, amount) VALUES ($1, $2, $3)',
      [expenseId, userId, contributor.amount]
    );
  }
}

interface FilterOptions {
  householdId?: number | string;
  startDate?: string;
  endDate?: string;
  categoryId?: number | string;
  search?: string;
}

function buildExpenseFilterClause({
  householdId,
  startDate,
  endDate,
  categoryId,
  search,
}: FilterOptions = {}): { whereClause: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (householdId !== undefined && householdId !== null) {
    params.push(householdId);
    conditions.push(`e.household_id = $${params.length}`);
  }

  if (startDate !== undefined && startDate !== null) {
    params.push(startDate);
    conditions.push(`e.date >= $${params.length}`);
  }

  if (endDate !== undefined && endDate !== null) {
    params.push(endDate);
    conditions.push(`e.date <= $${params.length}`);
  }

  if (categoryId !== undefined && categoryId !== null) {
    params.push(categoryId);
    conditions.push(`e.category_id = $${params.length}`);
  }

  if (search !== undefined && search !== null && search !== '') {
    params.push(`%${search}%`);
    conditions.push(`e.description ILIKE $${params.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereClause, params };
}

export async function countExpenses(
  env: WorkerBindings,
  options: FilterOptions = {}
): Promise<number> {
  const { whereClause, params } = buildExpenseFilterClause(options);
  const { rows } = await query<{ total: number }>(
    env,
    `SELECT COUNT(*)::int AS total FROM expenses e ${whereClause}`,
    params
  );
  return rows[0] ? Number(rows[0].total) : 0;
}

export async function listExpenses(
  env: WorkerBindings,
  {
    householdId,
    startDate,
    endDate,
    categoryId,
    search,
    limit = 100,
    offset = 0,
  }: FilterOptions & { limit?: number; offset?: number } = {}
): Promise<Record<string, unknown>[]> {
  const { whereClause, params } = buildExpenseFilterClause({
    householdId,
    startDate,
    endDate,
    categoryId,
    search,
  });

  params.push(limit);
  const limitParam = `$${params.length}`;
  params.push(offset);
  const offsetParam = `$${params.length}`;

  const sql = `
    ${EXPENSE_SELECT}
    ${whereClause}
    ${EXPENSE_GROUP_BY}
    ORDER BY e.date DESC, e.id DESC
    LIMIT ${limitParam} OFFSET ${offsetParam}
  `;

  const { rows } = await query(env, sql, params);
  return rows.map((r) => formatExpenseRow(r)!);
}

export async function findById(
  env: WorkerBindings,
  id: number | string
): Promise<Record<string, unknown> | null> {
  const sql = `
    ${EXPENSE_SELECT}
    WHERE e.id = $1
    ${EXPENSE_GROUP_BY}
  `;

  const { rows } = await query(env, sql, [id]);
  return formatExpenseRow(rows[0] || null);
}

export async function createExpense(
  env: WorkerBindings,
  {
    householdId,
    amount,
    description,
    date,
    categoryId,
    createdBy,
    contributors = [],
  }: {
    householdId: number | string;
    amount: number;
    description?: string | null;
    date: string;
    categoryId?: number | null;
    createdBy: number | string;
    contributors?: NormalizedContributor[];
  }
): Promise<Record<string, unknown> | null> {
  const createdId = await withTransaction(env, async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO expenses (household_id, amount, description, date, category_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [householdId, amount, description ?? null, date, categoryId ?? null, createdBy]
    );

    const id = rows[0].id;
    const contributorList =
      Array.isArray(contributors) && contributors.length > 0
        ? contributors
        : [{ user_id: Number(createdBy), amount }];

    await insertContributors(client, id, contributorList);
    return id;
  });

  return findById(env, createdId);
}

export async function updateExpense(
  env: WorkerBindings,
  id: number | string,
  { amount, description, date, categoryId, contributors }: NormalizedExpense = {}
): Promise<Record<string, unknown> | null> {
  const updated = await withTransaction(env, async (client) => {
    const setClauses: string[] = [];
    const params: unknown[] = [];

    if (amount !== undefined) {
      params.push(amount);
      setClauses.push(`amount = $${params.length}`);
    }
    if (description !== undefined) {
      params.push(description);
      setClauses.push(`description = $${params.length}`);
    }
    if (date !== undefined) {
      params.push(date);
      setClauses.push(`date = $${params.length}`);
    }
    if (categoryId !== undefined) {
      params.push(categoryId);
      setClauses.push(`category_id = $${params.length}`);
    }

    setClauses.push('updated_at = NOW()');
    params.push(id);

    const { rows } = await client.query<{ id: number }>(
      `UPDATE expenses SET ${setClauses.join(', ')} WHERE id = $${params.length} RETURNING id`,
      params
    );

    if (rows.length === 0) {
      return false;
    }

    if (Array.isArray(contributors)) {
      await client.query('DELETE FROM expense_contributors WHERE expense_id = $1', [id]);
      await insertContributors(client, id, contributors);
    }

    return true;
  });

  if (!updated) {
    return null;
  }

  return findById(env, id);
}

export async function deleteExpense(
  env: WorkerBindings,
  id: number | string
): Promise<{ id: number; household_id: number } | null> {
  const { rows } = await query<{ id: number; household_id: number }>(
    env,
    'DELETE FROM expenses WHERE id = $1 RETURNING id, household_id',
    [id]
  );
  return rows[0] || null;
}

export async function addContributor(
  env: WorkerBindings,
  expenseId: number | string,
  userId: number | string,
  amount: number
): Promise<Record<string, unknown>> {
  const { rows } = await query<Record<string, unknown>>(
    env,
    `INSERT INTO expense_contributors (expense_id, user_id, amount)
     VALUES ($1, $2, $3)
     ON CONFLICT (expense_id, user_id)
     DO UPDATE SET amount = EXCLUDED.amount
     RETURNING *`,
    [expenseId, userId, amount]
  );

  return {
    ...rows[0],
    amount: Number(rows[0].amount),
  };
}

export async function removeContributor(
  env: WorkerBindings,
  expenseId: number | string,
  userId: number | string
): Promise<Record<string, unknown> | null> {
  const { rows } = await query<Record<string, unknown>>(
    env,
    'DELETE FROM expense_contributors WHERE expense_id = $1 AND user_id = $2 RETURNING *',
    [expenseId, userId]
  );
  return rows[0] || null;
}

export async function createExpensesBatch(
  env: WorkerBindings,
  items: NormalizedExpense[],
  createdBy: number | string
): Promise<Record<string, unknown>[]> {
  const createdIds = await withTransaction(env, async (client) => {
    const ids: number[] = [];

    for (const item of items) {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO expenses (household_id, amount, description, date, category_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          item.householdId,
          item.amount,
          item.description ?? null,
          item.date,
          item.categoryId ?? null,
          createdBy,
        ]
      );

      const newId = rows[0].id;
      ids.push(newId);

      const contributorList =
        Array.isArray(item.contributors) && item.contributors.length > 0
          ? item.contributors
          : [{ user_id: Number(createdBy), amount: item.amount! }];

      await insertContributors(client, newId, contributorList);
    }

    return ids;
  });

  const results = await Promise.all(createdIds.map((id) => findById(env, id)));
  return results.filter((r): r is Record<string, unknown> => r !== null);
}

export async function splitUpdateExpense(
  env: WorkerBindings,
  existingId: number | string,
  items: NormalizedExpense[],
  createdBy: number | string
): Promise<Record<string, unknown>[] | null> {
  const resultIds = await withTransaction(env, async (client) => {
    const ids: Array<number | string> = [existingId];
    const primary = items[0];

    const updateRes = await client.query<{ id: number; household_id: number }>(
      `UPDATE expenses
       SET amount = $1,
           description = $2,
           date = $3,
           category_id = $4,
           updated_at = NOW()
       WHERE id = $5
       RETURNING id, household_id`,
      [
        primary.amount,
        primary.description ?? null,
        primary.date,
        primary.categoryId ?? null,
        existingId,
      ]
    );

    if (updateRes.rows.length === 0) {
      return null;
    }

    const householdId = updateRes.rows[0].household_id;

    if (Array.isArray(primary.contributors)) {
      await client.query('DELETE FROM expense_contributors WHERE expense_id = $1', [
        existingId,
      ]);
      if (primary.contributors.length > 0) {
        await insertContributors(client, existingId, primary.contributors);
      }
    }

    for (const item of items.slice(1)) {
      const insertRes = await client.query<{ id: number }>(
        `INSERT INTO expenses (household_id, amount, description, date, category_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [
          householdId,
          item.amount,
          item.description ?? null,
          item.date,
          item.categoryId ?? null,
          createdBy,
        ]
      );

      const newId = insertRes.rows[0].id;
      ids.push(newId);

      const contributorList =
        Array.isArray(item.contributors) && item.contributors.length > 0
          ? item.contributors
          : [{ user_id: Number(createdBy), amount: item.amount! }];

      await insertContributors(client, newId, contributorList);
    }

    return ids;
  });

  if (!resultIds) {
    return null;
  }

  const results = await Promise.all(resultIds.map((id) => findById(env, id)));
  return results.filter((r): r is Record<string, unknown> => r !== null);
}

export async function deleteExpensesBatch(
  env: WorkerBindings,
  ids: number[],
  userId: number | string
): Promise<{ deletedIds: number[]; deletedCount: number }> {
  const uniqueIds = Array.from(new Set(ids.map((id) => Number(id)))).filter(
    (id) => Number.isInteger(id) && id > 0
  );
  if (uniqueIds.length === 0) {
    return { deletedIds: [], deletedCount: 0 };
  }

  return withTransaction(env, async (client) => {
    const { rows } = await client.query<{ id: number }>(
      `DELETE FROM expenses e
       USING household_members hm
       WHERE e.household_id = hm.household_id
         AND hm.user_id = $2
         AND e.id = ANY($1::int[])
       RETURNING e.id`,
      [uniqueIds, userId]
    );
    const deletedIds = rows.map((r) => Number(r.id));
    return { deletedIds, deletedCount: deletedIds.length };
  });
}
