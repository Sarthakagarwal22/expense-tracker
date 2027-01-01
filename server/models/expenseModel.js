const { query, getClient } = require('../config/database');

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

/**
 * Normalize numeric fields on a returned expense row.
 * @param {object|null} row
 * @returns {object|null}
 */
function formatExpenseRow(row) {
  if (!row) return null;
  const contributors = Array.isArray(row.contributors)
    ? row.contributors.map((contributor) => ({
        ...contributor,
        amount: Number(contributor.amount),
      }))
    : [];

  return {
    ...row,
    amount: Number(row.amount),
    contributors,
  };
}

/**
 * Insert contributor records for an expense inside an active transaction.
 * @param {import('pg').PoolClient} client
 * @param {number|string} expenseId
 * @param {Array<{ user_id?: number|string, userId?: number|string, amount: number }>} contributors
 */
async function insertContributors(client, expenseId, contributors) {
  for (const contributor of contributors) {
    const userId = contributor.user_id ?? contributor.userId;
    await client.query(
      'INSERT INTO expense_contributors (expense_id, user_id, amount) VALUES ($1, $2, $3)',
      [expenseId, userId, contributor.amount]
    );
  }
}

function buildExpenseFilterClause({ householdId, startDate, endDate, categoryId, search } = {}) {
  const conditions = [];
  const params = [];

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

/**
 * Count total expenses matching optional filter criteria.
 * @param {object} [options]
 * @returns {Promise<number>}
 */
async function countExpenses(options = {}) {
  const { whereClause, params } = buildExpenseFilterClause(options);
  const { rows } = await query(
    `SELECT COUNT(*)::int AS total FROM expenses e ${whereClause}`,
    params
  );
  return rows[0] ? Number(rows[0].total) : 0;
}

/**
 * List expenses matching optional filter criteria in reverse chronological order.
 * @param {object} [options]
 * @returns {Promise<Array<object>>}
 */
async function listExpenses({
  householdId,
  startDate,
  endDate,
  categoryId,
  search,
  limit = 100,
  offset = 0,
} = {}) {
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

  const { rows } = await query(sql, params);
  return rows.map(formatExpenseRow);
}

/**
 * Find a single expense by ID with category, creator, and contributors.
 * @param {number|string} id
 * @returns {Promise<object|null>}
 */
async function findById(id) {
  const sql = `
    ${EXPENSE_SELECT}
    WHERE e.id = $1
    ${EXPENSE_GROUP_BY}
  `;

  const { rows } = await query(sql, [id]);
  return formatExpenseRow(rows[0] || null);
}

/**
 * Create a new expense and its contributors inside a transaction.
 * @param {object} data
 * @returns {Promise<object|null>}
 */
async function createExpense({
  householdId,
  amount,
  description,
  date,
  categoryId,
  createdBy,
  contributors = [],
}) {
  const client = await getClient();
  let createdExpense;

  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO expenses (household_id, amount, description, date, category_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [householdId, amount, description ?? null, date, categoryId ?? null, createdBy]
    );

    createdExpense = rows[0];

    const contributorList =
      Array.isArray(contributors) && contributors.length > 0
        ? contributors
        : [{ user_id: createdBy, amount }];

    await insertContributors(client, createdExpense.id, contributorList);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return findById(createdExpense.id);
}

/**
 * Update an existing expense and optionally replace its contributors inside a transaction.
 * @param {number|string} id
 * @param {object} updates
 * @returns {Promise<object|null>}
 */
async function updateExpense(id, { amount, description, date, categoryId, contributors } = {}) {
  const client = await getClient();

  try {
    await client.query('BEGIN');

    const setClauses = [];
    const params = [];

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

    const { rows } = await client.query(
      `UPDATE expenses SET ${setClauses.join(', ')} WHERE id = $${params.length} RETURNING id`,
      params
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    if (Array.isArray(contributors)) {
      await client.query('DELETE FROM expense_contributors WHERE expense_id = $1', [id]);
      await insertContributors(client, id, contributors);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return findById(id);
}

/**
 * Delete an expense by ID.
 * @param {number|string} id
 * @returns {Promise<{ id: number|string, household_id: number|string }|null>}
 */
async function deleteExpense(id) {
  const { rows } = await query(
    'DELETE FROM expenses WHERE id = $1 RETURNING id, household_id',
    [id]
  );
  return rows[0] || null;
}

/**
 * Add or update a contributor amount for an expense.
 * @param {number|string} expenseId
 * @param {number|string} userId
 * @param {number} amount
 * @returns {Promise<object>}
 */
async function addContributor(expenseId, userId, amount) {
  const { rows } = await query(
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

/**
 * Remove a contributor from an expense.
 * @param {number|string} expenseId
 * @param {number|string} userId
 * @returns {Promise<object|null>}
 */
async function removeContributor(expenseId, userId) {
  const { rows } = await query(
    'DELETE FROM expense_contributors WHERE expense_id = $1 AND user_id = $2 RETURNING *',
    [expenseId, userId]
  );
  return rows[0] || null;
}

/**
 * Create multiple expenses (and their contributors) atomically inside a single DB transaction.
 * If any insert fails, the entire transaction is rolled back.
 * @param {Array<object>} items
 * @param {number|string} createdBy
 * @returns {Promise<Array<object>>}
 */
async function createExpensesBatch(items, createdBy) {
  const client = await getClient();
  const createdIds = [];

  try {
    await client.query('BEGIN');

    for (const item of items) {
      const { rows } = await client.query(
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
      createdIds.push(newId);

      const contributorList =
        Array.isArray(item.contributors) && item.contributors.length > 0
          ? item.contributors
          : [{ user_id: createdBy, amount: item.amount }];

      await insertContributors(client, newId, contributorList);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return Promise.all(createdIds.map((id) => findById(id)));
}

/**
 * Atomically split an existing expense into multiple independent expenses:
 * updates `existingId` with `items[0]` and creates `items.slice(1)` as new expenses.
 * If any update or insert fails, the entire transaction is rolled back.
 * @param {number|string} existingId
 * @param {Array<object>} items
 * @param {number|string} createdBy
 * @returns {Promise<Array<object>|null>}
 */
async function splitUpdateExpense(existingId, items, createdBy) {
  const client = await getClient();
  const resultIds = [existingId];

  try {
    await client.query('BEGIN');

    const primary = items[0];
    const updateRes = await client.query(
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
      await client.query('ROLLBACK');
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
      const insertRes = await client.query(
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
      resultIds.push(newId);

      const contributorList =
        Array.isArray(item.contributors) && item.contributors.length > 0
          ? item.contributors
          : [{ user_id: createdBy, amount: item.amount }];

      await insertContributors(client, newId, contributorList);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return Promise.all(resultIds.map((id) => findById(id)));
}

/**
 * Delete multiple expenses atomically within a transaction, restricted strictly
 * to expenses belonging to households where `userId` is a member.
 * @param {Array<number>} ids
 * @param {number|string} userId
 * @returns {Promise<{ deletedIds: number[], deletedCount: number }>}
 */
async function deleteExpensesBatch(ids, userId) {
  const uniqueIds = Array.from(new Set(ids.map((id) => Number(id)))).filter(
    (id) => Number.isInteger(id) && id > 0
  );
  if (uniqueIds.length === 0) {
    return { deletedIds: [], deletedCount: 0 };
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `DELETE FROM expenses e
       USING household_members hm
       WHERE e.household_id = hm.household_id
         AND hm.user_id = $2
         AND e.id = ANY($1::int[])
       RETURNING e.id`,
      [uniqueIds, userId]
    );
    await client.query('COMMIT');
    const deletedIds = rows.map((r) => Number(r.id));
    return { deletedIds, deletedCount: deletedIds.length };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  listExpenses,
  countExpenses,
  findById,
  createExpense,
  createExpensesBatch,
  updateExpense,
  splitUpdateExpense,
  deleteExpense,
  deleteExpensesBatch,
  addContributor,
  removeContributor,
};
