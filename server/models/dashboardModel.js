const { query } = require('../config/database');
const {
  getSalaryMonthForDate,
  getSalaryMonthRange,
  shiftCalendarMonth,
} = require('../services/salaryMonth');

const UNCATEGORIZED_DEFAULTS = {
  name: 'Uncategorized',
  color: '#94a3b8',
  icon: '📦',
};

/**
 * Build a parameterized WHERE clause for household expenses with optional date bounds.
 * @param {number|string} householdId
 * @param {{ startDate?: string|Date, endDate?: string|Date }} [filters]
 * @returns {{ whereClause: string, params: Array }}
 */
function buildExpenseFilter(householdId, { startDate, endDate } = {}) {
  const params = [householdId];
  const conditions = ['e.household_id = $1'];

  if (startDate !== undefined && startDate !== null && startDate !== '') {
    params.push(startDate);
    conditions.push(`e.date >= $${params.length}`);
  }

  if (endDate !== undefined && endDate !== null && endDate !== '') {
    params.push(endDate);
    conditions.push(`e.date <= $${params.length}`);
  }

  return {
    whereClause: conditions.join(' AND '),
    params,
  };
}

/**
 * Compute a rounded percentage value safely when total is zero.
 * @param {number} part
 * @param {number} total
 * @returns {number}
 */
function calculatePercentage(part, total) {
  if (!total || total <= 0 || !part || part <= 0) return 0;
  return Number(((part / total) * 100).toFixed(2));
}

/**
 * Normalize numeric fields on a recent expense row.
 * @param {object} row
 * @returns {object}
 */
function formatRecentExpense(row) {
  const contributors = Array.isArray(row.contributors)
    ? row.contributors.map((contributor) => ({
        ...contributor,
        amount: Number(contributor.amount),
      }))
    : [];

  return {
    id: row.id,
    amount: Number(row.amount),
    description: row.description,
    date: row.date,
    category_id: row.category_id,
    category_name: row.category_name,
    category_color: row.category_color,
    category_icon: row.category_icon,
    created_by_name: row.created_by_name,
    contributors,
  };
}

/**
 * Fetch aggregated household spending stats, category breakdown, and user contributions.
 * @param {number|string} householdId
 * @param {{ startDate?: string|Date, endDate?: string|Date }} [options]
 * @returns {Promise<{
 *   totalSpent: number,
 *   expenseCount: number,
 *   averageExpense: number,
 *   categoryBreakdown: Array<object>,
 *   userContributions: Array<object>
 * }>}
 */
async function getHouseholdStats(householdId, { startDate, endDate } = {}) {
  const { whereClause, params } = buildExpenseFilter(householdId, { startDate, endDate });

  const totalsSql = `
    SELECT
      COALESCE(SUM(e.amount), 0)::float AS total_spent,
      COUNT(e.id)::int AS expense_count,
      COALESCE(AVG(e.amount), 0)::float AS average_expense
    FROM expenses e
    WHERE ${whereClause}
  `;

  const categorySql = `
    SELECT
      e.category_id,
      COALESCE(c.name, '${UNCATEGORIZED_DEFAULTS.name}') AS name,
      COALESCE(c.color, '${UNCATEGORIZED_DEFAULTS.color}') AS color,
      COALESCE(c.icon, '${UNCATEGORIZED_DEFAULTS.icon}') AS icon,
      COALESCE(SUM(e.amount), 0)::float AS total,
      COUNT(e.id)::int AS count
    FROM expenses e
    LEFT JOIN categories c ON c.id = e.category_id
    WHERE ${whereClause}
    GROUP BY e.category_id, c.name, c.color, c.icon
    ORDER BY total DESC, name ASC
  `;

  const contributionsSql = `
    SELECT
      u.id AS user_id,
      u.name,
      u.email,
      u.picture,
      COALESCE(SUM(ec.amount), 0)::float AS total_contributed,
      COUNT(DISTINCT ec.expense_id)::int AS expense_count
    FROM expense_contributors ec
    INNER JOIN expenses e ON e.id = ec.expense_id
    INNER JOIN users u ON u.id = ec.user_id
    WHERE ${whereClause}
    GROUP BY u.id, u.name, u.email, u.picture
    ORDER BY total_contributed DESC, u.name ASC
  `;

  const budgetAlertsSql = `
    WITH spend_agg AS (
      SELECT
        e.category_id,
        COALESCE(SUM(e.amount), 0)::float AS spent,
        COUNT(e.id)::int AS count
      FROM expenses e
      WHERE ${whereClause}
        AND e.category_id IS NOT NULL
      GROUP BY e.category_id
    )
    SELECT
      c.id AS category_id,
      c.name,
      c.color,
      c.icon,
      cb.amount::float AS budget,
      COALESCE(s.spent, 0)::float AS spent,
      COALESCE(s.count, 0)::int AS count,
      CASE
        WHEN cb.amount > 0 THEN ROUND(((COALESCE(s.spent, 0)::numeric / cb.amount::numeric) * 100), 2)::float
        ELSE 0
      END AS percentage
    FROM category_budgets cb
    INNER JOIN categories c ON c.id = cb.category_id
    LEFT JOIN spend_agg s ON s.category_id = cb.category_id
    WHERE cb.household_id = $1
    ORDER BY percentage DESC, spent DESC, c.name ASC
    LIMIT 3
  `;

  const [totalsResult, categoryResult, contributionsResult, budgetAlertsResult] =
    await Promise.all([
      query(totalsSql, params),
      query(categorySql, params),
      query(contributionsSql, params),
      query(budgetAlertsSql, params),
    ]);

  const totalsRow = totalsResult.rows[0] || {};
  const totalSpent = Number(totalsRow.total_spent || 0);
  const expenseCount = Number(totalsRow.expense_count || 0);
  const averageExpense = Number(totalsRow.average_expense || 0);

  const categoryBreakdown = categoryResult.rows.map((row) => {
    const total = Number(row.total || 0);
    return {
      category_id: row.category_id,
      name: row.name,
      color: row.color,
      icon: row.icon,
      total,
      count: Number(row.count || 0),
      percentage: calculatePercentage(total, totalSpent),
    };
  });

  const totalContributedAll = contributionsResult.rows.reduce(
    (sum, row) => sum + Number(row.total_contributed || 0),
    0
  );

  const userContributions = contributionsResult.rows.map((row) => {
    const totalContributed = Number(row.total_contributed || 0);
    return {
      user_id: row.user_id,
      name: row.name,
      email: row.email,
      picture: row.picture,
      total_contributed: totalContributed,
      expense_count: Number(row.expense_count || 0),
      percentage: calculatePercentage(totalContributed, totalContributedAll),
    };
  });

  const budgetAlerts = budgetAlertsResult.rows.map((row) => ({
    category_id: row.category_id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    budget: Number(row.budget || 0),
    spent: Number(row.spent || 0),
    remaining: Number((Number(row.budget || 0) - Number(row.spent || 0)).toFixed(2)),
    count: Number(row.count || 0),
    percentage: Number(row.percentage || 0),
  }));

  return {
    totalSpent,
    expenseCount,
    averageExpense,
    categoryBreakdown,
    userContributions,
    budgetAlerts,
  };
}

/**
 * Fetch spending trends for a contiguous window of weeks/months and the 10 most recent expenses.
 * @param {number|string} householdId
 * @param {{ period?: 'weekly'|'monthly', limit?: number, endDate?: string, startDate?: string }} [options]
 * @returns {Promise<{
 *   period: 'weekly'|'monthly',
 *   trends: Array<{ label: string, period_start: string, total: number, count: number }>,
 *   recentExpenses: Array<object>
 * }>}
 */
async function getHouseholdSummary(
  householdId,
  { period = 'monthly', limit = 5, startDate, endDate } = {}
) {
  const normalizedPeriod = period === 'weekly' ? 'weekly' : 'monthly';
  const truncUnit = normalizedPeriod === 'weekly' ? 'week' : 'month';
  const stepInterval = normalizedPeriod === 'weekly' ? '1 week' : '1 month';
  const labelFormat = normalizedPeriod === 'weekly' ? 'Mon DD' : 'Mon YY';
  const parsedLimit = Math.max(1, Number.parseInt(limit, 10) || 5);
  const stepsBack = parsedLimit - 1;

  const trendsSql = `
    WITH anchor AS (
      SELECT DATE_TRUNC('${truncUnit}', COALESCE($3::date, CURRENT_DATE))::date AS end_bucket
    ),
    series AS (
      SELECT generate_series(
        (SELECT end_bucket FROM anchor) - (${stepsBack} * INTERVAL '${stepInterval}'),
        (SELECT end_bucket FROM anchor),
        INTERVAL '${stepInterval}'
      )::date AS bucket
    ),
    agg AS (
      SELECT
        DATE_TRUNC('${truncUnit}', e.date)::date AS bucket,
        COALESCE(SUM(e.amount), 0)::float AS total,
        COUNT(e.id)::int AS count
      FROM expenses e
      WHERE e.household_id = $1
      GROUP BY DATE_TRUNC('${truncUnit}', e.date)::date
    )
    SELECT
      TO_CHAR(s.bucket, $2) AS label,
      TO_CHAR(s.bucket, 'YYYY-MM-DD') AS period_start,
      COALESCE(a.total, 0)::float AS total,
      COALESCE(a.count, 0)::int AS count
    FROM series s
    LEFT JOIN agg a ON a.bucket = s.bucket
    ORDER BY s.bucket ASC
  `;

  const recentConditions = ['e.household_id = $1'];
  const recentParams = [householdId];
  if (startDate) {
    recentParams.push(startDate);
    recentConditions.push(`e.date >= $${recentParams.length}`);
  }
  if (endDate) {
    recentParams.push(endDate);
    recentConditions.push(`e.date <= $${recentParams.length}`);
  }

  const recentExpensesSql = `
    SELECT
      e.id,
      e.amount::float AS amount,
      e.description,
      e.date,
      e.category_id,
      c.name AS category_name,
      c.color AS category_color,
      c.icon AS category_icon,
      u.name AS created_by_name,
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
    WHERE ${recentConditions.join(' AND ')}
    GROUP BY e.id, c.name, c.color, c.icon, u.name
    ORDER BY e.date DESC, e.id DESC
    LIMIT 10
  `;

  const [trends, recentExpensesResult] = await Promise.all([
    normalizedPeriod === 'monthly'
      ? (async () => {
          const anchor = getSalaryMonthForDate(endDate || new Date());
          const buckets = [];
          const bucketMap = new Map();
          for (let i = stepsBack; i >= 0; i -= 1) {
            const { year, month } = shiftCalendarMonth(anchor.year, anchor.month, -i);
            const key = `${year}-${String(month).padStart(2, '0')}`;
            const label = new Date(year, month - 1, 1).toLocaleDateString('en-US', {
              month: 'short',
              year: '2-digit',
            });
            const entry = {
              label,
              period_start: `${key}-01`,
              total: 0,
              count: 0,
            };
            buckets.push(entry);
            bucketMap.set(key, entry);
          }

          const first = shiftCalendarMonth(anchor.year, anchor.month, -stepsBack);
          const rangeStart = getSalaryMonthRange(first.year, first.month).startDate;
          const rangeEnd = getSalaryMonthRange(anchor.year, anchor.month).endDate;

          const { rows } = await query(
            `SELECT TO_CHAR(e.date, 'YYYY-MM-DD') AS date_str, e.amount::float AS amount
             FROM expenses e
             WHERE e.household_id = $1
               AND e.date >= $2::date
               AND e.date <= $3::date`,
            [householdId, rangeStart, rangeEnd]
          );

          for (const row of rows) {
            const { year, month } = getSalaryMonthForDate(row.date_str);
            const key = `${year}-${String(month).padStart(2, '0')}`;
            const bucket = bucketMap.get(key);
            if (bucket) {
              bucket.total += Number(row.amount || 0);
              bucket.count += 1;
            }
          }

          return buckets.map((b) => ({
            ...b,
            total: Math.round(b.total * 100) / 100,
          }));
        })()
      : query(trendsSql, [householdId, labelFormat, endDate || null]).then(
          (res) =>
            res.rows.map((row) => ({
              label: row.label,
              period_start: row.period_start,
              total: Number(row.total || 0),
              count: Number(row.count || 0),
            }))
        ),
    query(recentExpensesSql, recentParams),
  ]);

  const recentExpenses = recentExpensesResult.rows.map(formatRecentExpense);

  return {
    period: normalizedPeriod,
    trends,
    recentExpenses,
  };
}

module.exports = {
  getHouseholdStats,
  getHouseholdSummary,
};
