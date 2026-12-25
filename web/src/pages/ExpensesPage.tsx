import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { CategoryBadge } from '../components/CategoryBadge';
import { ExpenseFormModal } from '../components/ExpenseFormModal';
import { expensesApi } from '../services/api';
import type { Category, Expense, ExpensePayload, Household, PaginationMeta } from '../types';

const PAGE_SIZE = 20;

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

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 6 }, (_, i) => String(CURRENT_YEAR - i));

function getYearMonthDateRange(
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

interface MonthGroup {
  key: string;
  label: string;
  subtotal: number;
  items: Expense[];
}

function getMonthKeyAndLabel(dateString: string): { key: string; label: string } {
  const datePart = dateString.slice(0, 10);
  const parts = datePart.split('-').map(Number);
  if (parts.length === 3 && parts.every((part) => Number.isFinite(part))) {
    const [year, month] = parts;
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const label = new Date(year, month - 1, 1).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
    });
    return { key, label };
  }
  return { key: 'unknown', label: 'Other' };
}

function groupExpensesByMonth(list: Expense[]): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  const sorted = [...list].sort((a, b) => {
    const dateDiff = b.date.slice(0, 10).localeCompare(a.date.slice(0, 10));
    return dateDiff !== 0 ? dateDiff : b.id - a.id;
  });

  for (const expense of sorted) {
    const { key, label } = getMonthKeyAndLabel(expense.date);
    let group = groups.get(key);
    if (!group) {
      group = { key, label, subtotal: 0, items: [] };
      groups.set(key, group);
    }
    group.items.push(expense);
    group.subtotal += Number(expense.amount || 0);
  }

  return Array.from(groups.values());
}

export interface ExpensesPageProps {
  household: Household | null;
  categories: Category[];
  currentUserId: number;
  onDataChanged?: () => void;
  onCategoryCreated?: (category: Category) => void;
  openAddSignal?: number;
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(amount) || 0);
}

function formatDate(dateString: string): string {
  const datePart = dateString.slice(0, 10);
  const parts = datePart.split('-').map(Number);
  if (parts.length === 3 && parts.every((part) => Number.isFinite(part))) {
    const [year, month, day] = parts;
    return new Date(year, month - 1, day).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return dateString;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (
    typeof err === 'object' &&
    err !== null &&
    'response' in err &&
    typeof (err as { response?: { data?: { error?: unknown } } }).response?.data?.error === 'string'
  ) {
    return (err as { response: { data: { error: string } } }).response.data.error;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

/** Expenses management page with filtering, table view, and create/edit modal. */
export function ExpensesPage({
  household,
  categories,
  currentUserId,
  onDataChanged,
  onCategoryCreated,
  openAddSignal,
}: ExpensesPageProps) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationMeta>({
    total: 0,
    limit: PAGE_SIZE,
    offset: 0,
    hasMore: false,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [selectedYear, setSelectedYear] = useState<string>(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => String(new Date().getMonth() + 1));
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const effectiveDates = useMemo(() => {
    if (selectedYear || selectedMonth) {
      return getYearMonthDateRange(selectedYear, selectedMonth);
    }
    return {
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    };
  }, [selectedYear, selectedMonth, startDate, endDate]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);

  const lastHandledSignalRef = useRef<number>(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (
      openAddSignal !== undefined &&
      openAddSignal > 0 &&
      openAddSignal !== lastHandledSignalRef.current
    ) {
      lastHandledSignalRef.current = openAddSignal;
      if (household) {
        setEditingExpense(null);
        setIsModalOpen(true);
      }
    }
  }, [openAddSignal, household]);

  const memberNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const member of household?.members ?? []) {
      map.set(member.id, member.name);
    }
    return map;
  }, [household?.members]);

  const fetchExpenses = useCallback(async () => {
    if (!household) {
      setExpenses([]);
      setPagination({ total: 0, limit: PAGE_SIZE, offset: 0, hasMore: false });
      setIsLoading(false);
      setError(null);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const result = await expensesApi.listPaginated({
        household_id: household.id,
        startDate: effectiveDates.startDate,
        endDate: effectiveDates.endDate,
        category_id: categoryFilter ? Number(categoryFilter) : undefined,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      });
      setExpenses(result.expenses);
      setPagination(result.pagination);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load expenses. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  }, [household, effectiveDates.startDate, effectiveDates.endDate, categoryFilter, debouncedSearch, page]);

  useEffect(() => {
    setPage(1);
  }, [household?.id, effectiveDates.startDate, effectiveDates.endDate, categoryFilter, debouncedSearch]);

  useEffect(() => {
    let isActive = true;

    const load = async () => {
      if (!household) {
        if (isActive) {
          setExpenses([]);
          setPagination({ total: 0, limit: PAGE_SIZE, offset: 0, hasMore: false });
          setIsLoading(false);
          setError(null);
        }
        return;
      }

      if (isActive) {
        setIsLoading(true);
        setError(null);
      }

      try {
        const result = await expensesApi.listPaginated({
          household_id: household.id,
          startDate: effectiveDates.startDate,
          endDate: effectiveDates.endDate,
          category_id: categoryFilter ? Number(categoryFilter) : undefined,
          search: debouncedSearch || undefined,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        });
        if (isActive) {
          setExpenses(result.expenses);
          setPagination(result.pagination);
        }
      } catch (err) {
        if (isActive) {
          setError(extractErrorMessage(err, 'Failed to load expenses. Please try again.'));
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    };

    void load();

    return () => {
      isActive = false;
    };
  }, [household, effectiveDates.startDate, effectiveDates.endDate, categoryFilter, debouncedSearch, page]);

  const hasYearMonthFilter = Boolean(selectedYear || selectedMonth);
  const hasActiveFilters = Boolean(
    searchInput || categoryFilter || selectedYear || selectedMonth || startDate || endDate
  );

  const handleClearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setCategoryFilter('');
    setSelectedYear('');
    setSelectedMonth('');
    setStartDate('');
    setEndDate('');
  };

  const handleOpenAddModal = () => {
    setEditingExpense(null);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (expense: Expense) => {
    setEditingExpense(expense);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingExpense(null);
  };

  const handleSaveExpense = async (payload: ExpensePayload, existingId?: number) => {
    if (existingId !== undefined) {
      await expensesApi.update(existingId, payload);
    } else {
      await expensesApi.create(payload);
    }
    await fetchExpenses();
    onDataChanged?.();
  };

  const handleDeleteExpense = async (expense: Expense) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete "${expense.description}" (${formatCurrency(expense.amount)})?`
    );
    if (!confirmed) {
      return;
    }

    setError(null);
    setDeletingId(expense.id);
    try {
      await expensesApi.remove(expense.id);
      await fetchExpenses();
      onDataChanged?.();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete expense. Please try again.'));
    } finally {
      setDeletingId(null);
    }
  };

  const monthGroups = useMemo(() => groupExpensesByMonth(expenses), [expenses]);
  const totalPages = Math.max(1, Math.ceil(pagination.total / PAGE_SIZE));
  const columnCount = household?.enable_contributors !== false ? 6 : 5;

  const totalFilteredAmount = useMemo(
    () => expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
    [expenses]
  );

  if (!household) {
    return (
      <div className="stack">
        <div className="page-header">
          <div>
            <h1 className="page-title">Expenses</h1>
            <p className="page-subtitle">Track and split household spending.</p>
          </div>
        </div>
        <div className="card">
          <div className="empty-state">
            <p style={{ margin: 0, fontWeight: 500, color: 'var(--text-main)' }}>
              No household selected
            </p>
            <p style={{ margin: '6px 0 0', fontSize: '13px' }}>
              Select or create a household to view and manage expenses.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Expenses</h1>
          <p className="page-subtitle">
            {household.name} &middot; {expenses.length}{' '}
            {expenses.length === 1 ? 'expense' : 'expenses'} totaling{' '}
            <strong>{formatCurrency(totalFilteredAmount)}</strong>
          </p>
        </div>

        <button type="button" className="btn btn-primary" onClick={handleOpenAddModal}>
          <Plus size={16} />
          Add Expense
        </button>
      </div>

      <div
        className="filters-bar"
        role="search"
        aria-label="Filter expenses"
        style={{ position: 'sticky', top: 0, zIndex: 10 }}
      >
        <div style={{ position: 'relative', flex: '1 1 220px', minWidth: '180px' }}>
          <Search
            size={16}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: '12px',
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--text-subtle)',
              pointerEvents: 'none',
            }}
          />
          <input
            type="search"
            className="form-input"
            style={{ width: '100%', paddingLeft: '36px' }}
            placeholder="Search description..."
            aria-label="Search expenses"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>

        <select
          className="form-select"
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(event) => setCategoryFilter(event.target.value)}
        >
          <option value="">All Categories</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.icon ? `${category.icon} ` : ''}
              {category.name}
            </option>
          ))}
        </select>

        <select
          className="form-select"
          aria-label="Filter by year"
          value={selectedYear}
          onChange={(event) => {
            setSelectedYear(event.target.value);
            setStartDate('');
            setEndDate('');
          }}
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
          aria-label="Filter by month"
          value={selectedMonth}
          onChange={(event) => {
            const nextMonth = event.target.value;
            setSelectedMonth(nextMonth);
            if (nextMonth && !selectedYear) {
              setSelectedYear(String(CURRENT_YEAR));
            }
            setStartDate('');
            setEndDate('');
          }}
        >
          <option value="">All Months</option>
          {MONTH_OPTIONS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>

        <input
          type="date"
          className="form-input"
          aria-label="Start date"
          value={startDate}
          onChange={(event) => {
            setStartDate(event.target.value);
            setSelectedYear('');
            setSelectedMonth('');
          }}
        />

        <input
          type="date"
          className="form-input"
          aria-label="End date"
          value={endDate}
          onChange={(event) => {
            setEndDate(event.target.value);
            setSelectedYear('');
            setSelectedMonth('');
          }}
        />

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleClearFilters}
          disabled={!hasActiveFilters}
        >
          Clear Filters
        </button>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ marginLeft: 'auto' }}
            onClick={() => void fetchExpenses()}
          >
            Retry
          </button>
        </div>
      )}

      <div className="table-wrap">
        {isLoading ? (
          <div
            className="empty-state"
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}
          >
            <span className="spinner" aria-hidden="true" />
            <span>Loading expenses...</span>
          </div>
        ) : expenses.length === 0 ? (
          <div className="empty-state">
            <p style={{ margin: 0, fontWeight: 500, color: 'var(--text-main)' }}>
              {hasYearMonthFilter
                ? 'No expense'
                : hasActiveFilters
                  ? 'No expenses match your filters'
                  : 'No expenses yet'}
            </p>
            {!hasYearMonthFilter && (
              <p style={{ margin: '6px 0 16px', fontSize: '13px' }}>
                {hasActiveFilters
                  ? 'Try adjusting or clearing your search and date filters.'
                  : 'Add your first household expense to start tracking shared spending.'}
              </p>
            )}
            {hasYearMonthFilter ? null : hasActiveFilters ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleClearFilters}>
                Clear Filters
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={handleOpenAddModal}>
                <Plus size={15} />
                Add Expense
              </button>
            )}
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th>Category</th>
                {household.enable_contributors !== false && <th>Contributors</th>}
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {monthGroups.map((group) => (
                <Fragment key={group.key}>
                  <tr style={{ backgroundColor: 'var(--bg-subtle, #f8fafc)' }}>
                    <td
                      colSpan={columnCount}
                      style={{
                        padding: '10px 16px',
                        fontWeight: 600,
                        fontSize: '13px',
                        color: 'var(--text-main)',
                        borderTop: '1px solid var(--border-color)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <span>
                          {group.label}{' '}
                          <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                            ({group.items.length} {group.items.length === 1 ? 'item' : 'items'})
                          </span>
                        </span>
                        <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
                          {formatCurrency(group.subtotal)}
                        </span>
                      </div>
                    </td>
                  </tr>
                  {group.items.map((expense) => {
                    const isDeleting = deletingId === expense.id;
                    return (
                      <tr key={expense.id}>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                          {formatDate(expense.date)}
                        </td>
                        <td style={{ fontWeight: 500 }}>{expense.description}</td>
                        <td>
                          <CategoryBadge
                            name={expense.category_name}
                            color={expense.category_color}
                            icon={expense.category_icon}
                          />
                        </td>
                        {household.enable_contributors !== false && (
                        <td>
                          {expense.contributors && expense.contributors.length > 0 ? (
                            <div className="contributor-list">
                              {expense.contributors.map((contributor, index) => {
                                const displayName =
                                  contributor.name ||
                                  memberNameById.get(contributor.user_id) ||
                                  `Member #${contributor.user_id}`;
                                return (
                                  <span
                                    key={contributor.id ?? `${expense.id}-${contributor.user_id}-${index}`}
                                    className="contributor-chip"
                                  >
                                    <span>{displayName}</span>
                                    <span style={{ color: 'var(--text-muted)' }}>
                                      {formatCurrency(contributor.amount)}
                                    </span>
                                  </span>
                                );
                              })}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--text-subtle)', fontSize: '13px' }}>—</span>
                          )}
                        </td>
                        )}
                        <td className="amount-cell">{formatCurrency(expense.amount)}</td>
                        <td className="actions-cell">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Edit ${expense.description}`}
                            title="Edit expense"
                            onClick={() => handleOpenEditModal(expense)}
                            disabled={isDeleting}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ color: 'var(--danger)' }}
                            aria-label={`Delete ${expense.description}`}
                            title="Delete expense"
                            onClick={() => void handleDeleteExpense(expense)}
                            disabled={isDeleting}
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {pagination.total > PAGE_SIZE && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Showing {pagination.offset + 1}–{Math.min(pagination.offset + expenses.length, pagination.total)} of{' '}
            {pagination.total} expenses
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              disabled={page <= 1 || isLoading}
            >
              <ChevronLeft size={15} />
              Previous
            </button>
            <span style={{ fontSize: 13, fontWeight: 500 }}>
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setPage((prev) => prev + 1)}
              disabled={!pagination.hasMore || isLoading}
            >
              Next
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      )}

      <ExpenseFormModal
        isOpen={isModalOpen}
        householdId={household.id}
        members={household.members ?? []}
        categories={categories}
        initialExpense={editingExpense}
        currentUserId={currentUserId}
        enableContributors={household.enable_contributors !== false}
        onClose={handleCloseModal}
        onSave={handleSaveExpense}
        onCategoryCreated={onCategoryCreated}
      />
    </div>
  );
}
