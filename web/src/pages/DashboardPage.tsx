import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Plus,
  Receipt,
  TrendingUp,
  Users,
} from 'lucide-react';
import { CategoryBadge } from '../components/CategoryBadge';
import { dashboardApi } from '../services/api';
import type { DashboardStats, DashboardSummary, Household } from '../types';

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 6 }, (_, i) => String(CURRENT_YEAR - i));
const MONTH_OPTIONS = [
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];
const TREND_WINDOW_SIZE = 5;

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getYearMonthRange(
  selectedYear: string,
  selectedMonth: string
): { startDate?: string; endDate?: string } {
  if (!selectedYear && !selectedMonth) {
    return {};
  }
  const year = Number(selectedYear || CURRENT_YEAR);
  if (selectedMonth) {
    const month = Number(selectedMonth);
    const lastDay = new Date(year, month, 0).getDate();
    const mm = String(month).padStart(2, '0');
    return {
      startDate: `${year}-${mm}-01`,
      endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}

function getTrendWindowEndDate(period: Period, windowOffset: number): string {
  const now = new Date();
  if (period === 'weekly') {
    const target = new Date(now);
    target.setDate(target.getDate() - windowOffset * 7);
    return formatIsoDate(target);
  }
  const target = new Date(now.getFullYear(), now.getMonth() - windowOffset, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(lastDay);
  return formatIsoDate(target);
}

function readLocalCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeLocalCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export interface DashboardPageProps {
  household: Household | null;
  onQuickAdd?: () => void;
}

type Period = 'monthly' | 'weekly';

const currencyFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatCurrency(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  return currencyFormatter.format(Number.isFinite(num) ? num : 0);
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getInitial(name?: string | null, email?: string | null): string {
  const source = (name || email || '?').trim();
  return source.charAt(0).toUpperCase() || '?';
}

/** Household expense dashboard with KPIs, category & trend charts, member splits, and recent expenses. */
export function DashboardPage({ household, onQuickAdd }: DashboardPageProps) {
  const [period, setPeriod] = useState<Period>('monthly');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [selectedYear, setSelectedYear] = useState<string>(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => String(new Date().getMonth() + 1));
  const [trendOffset, setTrendOffset] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);

  const dateRange = useMemo(
    () => getYearMonthRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );
  const trendEndDate = useMemo(
    () => getTrendWindowEndDate(period, trendOffset),
    [period, trendOffset]
  );

  const loadDashboard = useCallback(
    async (
      householdId: number,
      activePeriod: Period,
      range: { startDate?: string; endDate?: string },
      windowEnd: string
    ) => {
      const statsKey = `dash_stats_${householdId}_${range.startDate ?? 'all'}_${range.endDate ?? 'all'}`;
      const summaryKey = `dash_summary_${householdId}_${activePeriod}_${windowEnd}_${range.startDate ?? 'all'}`;
      const cachedStats = readLocalCache<DashboardStats>(statsKey);
      const cachedSummary = readLocalCache<DashboardSummary>(summaryKey);
      if (cachedStats) setStats(cachedStats);
      if (cachedSummary) setSummary(cachedSummary);

      setLoading(true);
      setError(null);
      try {
        const [statsData, summaryData] = await Promise.all([
          dashboardApi.getStats(householdId, range),
          dashboardApi.getSummary(householdId, {
            period: activePeriod,
            limit: TREND_WINDOW_SIZE,
            startDate: range.startDate,
            endDate: range.endDate ?? windowEnd,
          }),
        ]);
        writeLocalCache(statsKey, statsData);
        writeLocalCache(summaryKey, summaryData);
        return { statsData, summaryData };
      } catch (err: unknown) {
        const message =
          (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data
            ?.error ||
          (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          (err instanceof Error ? err.message : 'Failed to load dashboard data.');
        throw new Error(message);
      }
    },
    []
  );

  useEffect(() => {
    if (!household?.id) {
      setStats(null);
      setSummary(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    loadDashboard(household.id, period, dateRange, trendEndDate)
      .then(({ statsData, summaryData }) => {
        if (cancelled) return;
        setStats(statsData);
        setSummary(summaryData);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [household?.id, period, dateRange, trendEndDate, loadDashboard]);

  const handleRetry = () => {
    if (!household?.id) return;
    loadDashboard(household.id, period, dateRange, trendEndDate)
      .then(({ statsData, summaryData }) => {
        setStats(statsData);
        setSummary(summaryData);
      })
      .catch((err: Error) => {
        setError(err.message);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  if (!household) {
    return (
      <div className="card empty-state">
        <Users size={36} strokeWidth={1.5} style={{ marginBottom: 12, color: 'var(--text-subtle)' }} />
        <h2 className="card-title" style={{ marginBottom: 6 }}>
          No household selected
        </h2>
        <p style={{ margin: 0 }}>
          Select or create a household to view spending analytics and recent expenses.
        </p>
      </div>
    );
  }

  const categoryBreakdown = stats?.categoryBreakdown ?? [];
  const budgetAlerts = (stats?.budgetAlerts ?? []).slice(0, 3);
  const userContributions = stats?.userContributions ?? [];
  const trends = summary?.trends ?? [];
  const recentExpenses = summary?.recentExpenses ?? [];

  const totalSpent = Number(stats?.totalSpent ?? 0);
  const expenseCount = Number(stats?.expenseCount ?? 0);
  const averageExpense = Number(stats?.averageExpense ?? 0);
  const showContributors = household.enable_contributors !== false;

  return (
    <div className="stack">
      <div
        className="filters-bar"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          marginBottom: 0,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select
            className="form-select"
            aria-label="Dashboard year"
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            style={{ width: 'auto', minWidth: 120 }}
          >
            <option value="">All Years</option>
            {YEAR_OPTIONS.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
          <select
            className="form-select"
            aria-label="Dashboard month"
            value={selectedMonth}
            onChange={(e) => {
              const next = e.target.value;
              setSelectedMonth(next);
              if (next && !selectedYear) {
                setSelectedYear(String(CURRENT_YEAR));
              }
            }}
            style={{ width: 'auto', minWidth: 140 }}
          >
            <option value="">All Months</option>
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        {loading && stats && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
            <span className="spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
            Refreshing...
          </span>
        )}
      </div>

      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">{household.name}</h1>
          <p className="page-subtitle">
            Spending overview and member contributions ({period === 'monthly' ? 'Monthly' : 'Weekly'})
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div className="toggle-group" role="group" aria-label="Trend period">
            <button
              type="button"
              className={`toggle-btn${period === 'monthly' ? ' active' : ''}`}
              onClick={() => setPeriod('monthly')}
              aria-pressed={period === 'monthly'}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`toggle-btn${period === 'weekly' ? ' active' : ''}`}
              onClick={() => setPeriod('weekly')}
              aria-pressed={period === 'weekly'}
            >
              Weekly
            </button>
          </div>

          {onQuickAdd && (
            <button type="button" className="btn btn-primary" onClick={onQuickAdd}>
              <Plus size={16} />
              <span>Add Expense</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert" style={{ justifyContent: 'space-between' }}>
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleRetry}>
            Retry
          </button>
        </div>
      )}

      {loading && !stats && !summary ? (
        <div className="card empty-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <span className="spinner" aria-hidden="true" />
          <span>Loading dashboard analytics...</span>
        </div>
      ) : (
        <>
          <div className="grid-3">
            <div className="card">
              <div className="card-header" style={{ marginBottom: 8 }}>
                <span className="kpi-label" style={{ marginBottom: 0 }}>
                  Total Spending
                </span>
                <TrendingUp size={18} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              </div>
              <div className="kpi-value">{formatCurrency(totalSpent)}</div>
              <div className="kpi-meta">Combined household total</div>
            </div>

            <div className="card">
              <div className="card-header" style={{ marginBottom: 8 }}>
                <span className="kpi-label" style={{ marginBottom: 0 }}>
                  Total Expenses
                </span>
                <Receipt size={18} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              </div>
              <div className="kpi-value">{expenseCount.toLocaleString('en-IN')}</div>
              <div className="kpi-meta">
                {expenseCount === 1 ? '1 recorded transaction' : `${expenseCount.toLocaleString('en-US')} recorded transactions`}
              </div>
            </div>

            <div className="card">
              <div className="card-header" style={{ marginBottom: 8 }}>
                <span className="kpi-label" style={{ marginBottom: 0 }}>
                  Average Expense
                </span>
                <Users size={18} style={{ color: 'var(--primary)' }} aria-hidden="true" />
              </div>
              <div className="kpi-value">{formatCurrency(averageExpense)}</div>
              <div className="kpi-meta">Per expense transaction</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle
                  size={18}
                  style={{
                    color: budgetAlerts.some((b) => b.percentage >= 80)
                      ? 'var(--danger)'
                      : 'var(--primary)',
                  }}
                  aria-hidden="true"
                />
                <h2 className="card-title">Top 3 Budgets at Risk</h2>
              </div>
              <Link to="/budgets" className="btn btn-ghost btn-sm">
                Manage Budgets →
              </Link>
            </div>

            {budgetAlerts.length === 0 ? (
              <div className="empty-state" style={{ padding: '20px 12px' }}>
                No category budgets set yet.{' '}
                <Link to="/budgets" style={{ color: 'var(--primary)', fontWeight: 600 }}>
                  Set your first budget
                </Link>{' '}
                to track overflow risk.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {budgetAlerts.map((item) => {
                  const pct = Number(item.percentage || 0);
                  const barColor =
                    pct >= 100 ? '#dc2626' : pct >= 80 ? '#d97706' : '#16a34a';
                  return (
                    <div key={item.category_id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span aria-hidden="true">{item.icon || '📦'}</span>
                          <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                            {item.name}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <span style={{ color: 'var(--text-muted)' }}>
                            {formatCurrency(item.spent)} / {formatCurrency(item.budget)}
                          </span>
                          <span style={{ color: barColor, fontWeight: 700, minWidth: 46, textAlign: 'right' }}>
                            {pct.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                      <div
                        style={{
                          height: 8,
                          borderRadius: 999,
                          backgroundColor: 'var(--bg-subtle)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.min(100, pct)}%`,
                            height: '100%',
                            borderRadius: 999,
                            backgroundColor: barColor,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Category Breakdown</h2>
              </div>

              {categoryBreakdown.length === 0 ? (
                <div className="empty-state" style={{ padding: '32px 16px' }}>
                  No category spending recorded yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ width: '100%', height: 240 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={categoryBreakdown}
                          dataKey="total"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={88}
                          paddingAngle={2}
                        >
                          {categoryBreakdown.map((item, idx) => (
                            <Cell
                              key={item.category_id ?? `uncategorized-${idx}`}
                              fill={item.color || '#64748b'}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) => formatCurrency(Number(value ?? 0))}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {categoryBreakdown.map((item, idx) => (
                      <div
                        key={item.category_id ?? `legend-${idx}`}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span
                            className="category-dot"
                            style={{ backgroundColor: item.color || '#64748b' }}
                            aria-hidden="true"
                          />
                          <span aria-hidden="true">{item.icon || '📦'}</span>
                          <span
                            style={{
                              fontWeight: 500,
                              color: 'var(--text-main)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.name || 'Uncategorized'}
                          </span>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            whiteSpace: 'nowrap',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span style={{ fontWeight: 600 }}>{formatCurrency(item.total)}</span>
                          <span style={{ color: 'var(--text-muted)', minWidth: 44, textAlign: 'right' }}>
                            {Number(item.percentage ?? 0).toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                <h2 className="card-title">
                  Spending Trends ({period === 'monthly' ? '5 Months' : '5 Weeks'})
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTrendOffset((prev) => prev + 1)}
                    aria-label="Previous 5 periods"
                    disabled={loading}
                  >
                    <ChevronLeft size={14} />
                    Prev
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setTrendOffset((prev) => Math.max(0, prev - 1))}
                    aria-label="Next 5 periods"
                    disabled={trendOffset <= 0 || loading}
                  >
                    Next
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              {trends.length === 0 ? (
                <div className="empty-state" style={{ padding: '32px 16px' }}>
                  No trend data available for this period.
                </div>
              ) : (
                <div style={{ width: '100%', height: 300 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trends} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748b', fontSize: 12 }}
                        axisLine={{ stroke: '#e2e8f0' }}
                        tickLine={false}
                      />
                      <YAxis
                        tickFormatter={(val) => `₹${val}`}
                        tick={{ fill: '#64748b', fontSize: 12 }}
                        axisLine={false}
                        tickLine={false}
                        width={60}
                      />
                      <Tooltip
                        formatter={(value) => [formatCurrency(Number(value ?? 0)), 'Total']}
                      />
                      <Bar dataKey="total" fill="#4f46e5" radius={[6, 6, 0, 0]} maxBarSize={48} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {showContributors && (
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Member Contributions</h2>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {userContributions.length}{' '}
                {userContributions.length === 1 ? 'contributor' : 'contributors'}
              </span>
            </div>

            {userContributions.length === 0 ? (
              <div className="empty-state" style={{ padding: '24px 16px' }}>
                No member contributions recorded yet.
              </div>
            ) : (
              <div>
                {userContributions.map((member) => {
                  const pct = Math.max(0, Math.min(100, Number(member.percentage ?? 0)));
                  return (
                    <div
                      key={member.user_id}
                      className="member-row"
                      style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          {member.picture ? (
                            <img
                              src={member.picture}
                              alt={member.name || member.email}
                              className="avatar"
                            />
                          ) : (
                            <span className="avatar" aria-hidden="true">
                              {getInitial(member.name, member.email)}
                            </span>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                color: 'var(--text-main)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {member.name || member.email}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {member.expense_count}{' '}
                              {member.expense_count === 1 ? 'expense' : 'expenses'}
                            </div>
                          </div>
                        </div>

                        <div
                          style={{
                            textAlign: 'right',
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                            {formatCurrency(member.total_contributed)}
                          </span>
                          <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)' }}>
                            ({pct.toFixed(1)}%)
                          </span>
                        </div>
                      </div>

                      <div className="progress-track" aria-label={`${member.name} contribution`}>
                        <div className="progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Recent Expenses</h2>
              {loading && <span className="spinner" style={{ width: 16, height: 16 }} aria-label="Refreshing" />}
            </div>

            {recentExpenses.length === 0 ? (
              <div className="empty-state" style={{ padding: '32px 16px' }}>
                <p style={{ margin: '0 0 12px' }}>No expenses recorded in this household yet.</p>
                {onQuickAdd && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onQuickAdd}>
                    <Plus size={14} />
                    <span>Add your first expense</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Added By</th>
                      {showContributors && <th>Contributors</th>}
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentExpenses.map((expense) => (
                      <tr key={expense.id}>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                          {formatDate(expense.date)}
                        </td>
                        <td style={{ fontWeight: 500 }}>{expense.description || 'Untitled expense'}</td>
                        <td>
                          <CategoryBadge
                            name={expense.category_name}
                            color={expense.category_color}
                            icon={expense.category_icon}
                          />
                        </td>
                        <td style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {expense.created_by_name || '—'}
                        </td>
                        {showContributors && (
                        <td>
                          {expense.contributors && expense.contributors.length > 0 ? (
                            <div className="contributor-list">
                              {expense.contributors.map((contributor, index) => (
                                <span
                                  key={contributor.id ?? `${expense.id}-${contributor.user_id}-${index}`}
                                  className="contributor-chip"
                                >
                                  <span>{contributor.name || contributor.email || `User #${contributor.user_id}`}</span>
                                  <span style={{ color: 'var(--text-muted)' }}>
                                    {formatCurrency(contributor.amount)}
                                  </span>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--text-subtle)', fontSize: 12 }}>—</span>
                          )}
                        </td>
                        )}
                        <td className="amount-cell">{formatCurrency(expense.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
