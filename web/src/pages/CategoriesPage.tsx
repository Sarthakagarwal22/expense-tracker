import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Pencil, Plus, Trash2, Wallet, X } from 'lucide-react';
import { CategoryBadge } from '../components/CategoryBadge';
import { categoriesApi } from '../services/api';
import type { Category, Household } from '../types';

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

function getYearMonthRange(
  selectedYear: string,
  selectedMonth: string
): { startDate?: string; endDate?: string } {
  if (!selectedYear && !selectedMonth) return {};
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

export interface CategoriesPageProps {
  household: Household | null;
  categories: Category[];
  onRefresh: () => Promise<void>;
}

const PRESET_COLORS = [
  '#f97316',
  '#3b82f6',
  '#ef4444',
  '#a855f7',
  '#ec4899',
  '#22c55e',
  '#14b8a6',
  '#6366f1',
  '#eab308',
  '#64748b',
] as const;

const PRESET_EMOJIS = [
  '🍔',
  '🚗',
  '💡',
  '🎬',
  '🛍️',
  '🛒',
  '💊',
  '🏠',
  '✈️',
  '☕',
  '📚',
  '🐾',
  '🎁',
  '📦',
] as const;

const DEFAULT_COLOR = PRESET_COLORS[0];
const DEFAULT_ICON = PRESET_EMOJIS[0];

function isDefaultCategory(category: Category): boolean {
  return Boolean(
    category.is_default || (category.household_id == null && category.created_by === null)
  );
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function getProgressColor(percent: number): string {
  if (percent >= 100) return '#dc2626';
  if (percent >= 80) return '#d97706';
  return '#16a34a';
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

/** Budget & Category management page: recurring monthly budgets, spend progress, category CRUD, and expense reassignment on delete. */
export function CategoriesPage({ household, categories, onRefresh }: CategoriesPageProps) {
  const [selectedYear, setSelectedYear] = useState<string>(() => String(CURRENT_YEAR));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => String(new Date().getMonth() + 1));
  const [budgetCategories, setBudgetCategories] = useState<Category[]>(categories);
  const [loadingPeriod, setLoadingPeriod] = useState(false);

  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(DEFAULT_COLOR);
  const [icon, setIcon] = useState<string>(DEFAULT_ICON);
  const [budgetInput, setBudgetInput] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [reassignTo, setReassignTo] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const dateRange = useMemo(
    () => getYearMonthRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const periodLabel = useMemo(() => {
    const m = MONTH_OPTIONS.find((opt) => opt.value === selectedMonth)?.label;
    if (m && selectedYear) return `${m} ${selectedYear}`;
    if (selectedYear) return selectedYear;
    return 'All Time';
  }, [selectedYear, selectedMonth]);

  const loadPeriodCategories = useCallback(async () => {
    if (!household) {
      setBudgetCategories(categories);
      return;
    }
    setLoadingPeriod(true);
    try {
      const list = await categoriesApi.list(household.id, dateRange);
      setBudgetCategories(list);
    } catch {
      setBudgetCategories(categories);
    } finally {
      setLoadingPeriod(false);
    }
  }, [household, dateRange, categories]);

  useEffect(() => {
    void loadPeriodCategories();
  }, [loadPeriodCategories]);

  const activeCategories = budgetCategories.length > 0 ? budgetCategories : categories;

  const isEditingDefault = editingCategory ? isDefaultCategory(editingCategory) : false;

  const totals = useMemo(() => {
    let totalBudget = 0;
    let totalSpentBudgeted = 0;
    let budgetedCount = 0;
    let overBudgetCount = 0;

    for (const c of activeCategories) {
      const budget = Number(c.budget ?? 0);
      const spent = Number(c.spent ?? 0);
      if (budget > 0) {
        totalBudget += budget;
        totalSpentBudgeted += spent;
        budgetedCount += 1;
        if (spent >= budget) {
          overBudgetCount += 1;
        }
      }
    }

    return { totalBudget, totalSpentBudgeted, budgetedCount, overBudgetCount };
  }, [activeCategories]);

  const sortedCategories = useMemo(() => {
    return [...activeCategories].sort((a, b) => {
      const aHas = a.budget != null && a.budget > 0;
      const bHas = b.budget != null && b.budget > 0;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      if (aHas && bHas) {
        const aPct = (a.spent ?? 0) / (a.budget as number);
        const bPct = (b.spent ?? 0) / (b.budget as number);
        return bPct - aPct;
      }
      return a.name.localeCompare(b.name);
    });
  }, [activeCategories]);

  const reassignOptions = useMemo(() => {
    if (!deleteTarget) return [];
    return activeCategories.filter((c) => c.id !== deleteTarget.id);
  }, [activeCategories, deleteTarget]);

  const resetForm = () => {
    setEditingCategory(null);
    setName('');
    setColor(DEFAULT_COLOR);
    setIcon(DEFAULT_ICON);
    setBudgetInput('');
  };

  const handleStartEdit = (category: Category) => {
    setError(null);
    setSuccessMsg(null);
    setEditingCategory(category);
    setName(category.name);
    setColor(category.color || DEFAULT_COLOR);
    setIcon(category.icon || DEFAULT_ICON);
    setBudgetInput(category.budget != null && category.budget > 0 ? String(category.budget) : '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setError(null);
    resetForm();
  };

  const parseOptionalBudget = (): { valid: true; value: number | null | undefined } | { valid: false; message: string } => {
    const trimmed = budgetInput.trim();
    if (!trimmed) {
      return { valid: true, value: editingCategory ? null : undefined };
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { valid: false, message: 'Budget must be a valid non-negative number.' };
    }
    if (parsed === 0) {
      return { valid: true, value: editingCategory ? null : undefined };
    }
    return { valid: true, value: Math.round(parsed * 100) / 100 };
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const budgetCheck = parseOptionalBudget();
    if (!budgetCheck.valid) {
      setError(budgetCheck.message);
      return;
    }

    const trimmedName = name.trim();
    if (!isEditingDefault && !trimmedName) {
      setError('Category name is required.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingCategory) {
        if (isEditingDefault) {
          await categoriesApi.setBudget(editingCategory.id, {
            householdId: household?.id,
            amount: budgetCheck.value ?? null,
          });
          setSuccessMsg(`Updated monthly budget for "${editingCategory.name}".`);
        } else {
          await categoriesApi.update(editingCategory.id, {
            householdId: household?.id,
            name: trimmedName,
            color,
            icon,
            budget: budgetCheck.value ?? null,
          });
          setSuccessMsg(`Saved changes to "${trimmedName}".`);
        }
      } else {
        await categoriesApi.create({
          householdId: household?.id,
          name: trimmedName,
          color,
          icon,
          budget: budgetCheck.value ?? null,
        });
        setSuccessMsg(`Created category "${trimmedName}".`);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      setError(
        extractErrorMessage(
          err,
          editingCategory ? 'Failed to update category.' : 'Failed to create category.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const openDeleteModal = (category: Category) => {
    setError(null);
    setSuccessMsg(null);
    setDeleteTarget(category);
    const otherCat = categories.find(
      (c) => c.id !== category.id && c.name.toLowerCase() === 'miscellaneous'
    );
    setReassignTo(otherCat ? String(otherCat.id) : '');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    setIsDeleting(true);
    try {
      const targetId = reassignTo ? Number(reassignTo) : null;
      const result = await categoriesApi.remove(deleteTarget.id, targetId);
      if (editingCategory?.id === deleteTarget.id) {
        resetForm();
      }
      const targetName = targetId
        ? categories.find((c) => c.id === targetId)?.name || 'selected category'
        : 'Uncategorized';
      setSuccessMsg(
        result.reassignedCount > 0
          ? `Deleted "${deleteTarget.name}" and reassigned ${result.reassignedCount} expense(s) to ${targetName}.`
          : `Deleted "${deleteTarget.name}".`
      );
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to delete category.'));
    } finally {
      setIsDeleting(false);
    }
  };

  const overallPercent =
    totals.totalBudget > 0 ? Math.min(100, (totals.totalSpentBudgeted / totals.totalBudget) * 100) : 0;

  return (
    <div className="stack">
      <div
        className="card"
        style={{
          position: 'sticky',
          top: 64,
          zIndex: 20,
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select
            className="form-select"
            aria-label="Budget year"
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
            aria-label="Budget month"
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
        {loadingPeriod && (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-muted)',
            }}
          >
            <span className="spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
            Refreshing...
          </span>
        )}
      </div>

      <div className="page-header">
        <div>
          <h1 className="page-title">Budget</h1>
          <p className="page-subtitle">
            Set recurring monthly budgets per category and track spending for {periodLabel} in{' '}
            {household ? household.name : 'your household'}.
          </p>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="success-banner" role="status">
          {successMsg}
        </div>
      )}

      <div className="grid-3">
        <div className="card">
          <div className="kpi-label">Total Monthly Budget</div>
          <div className="kpi-value">{formatCurrency(totals.totalBudget)}</div>
          <div className="kpi-meta">
            <Wallet size={14} aria-hidden="true" />
            <span>{totals.budgetedCount} categories budgeted</span>
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">Spent · {periodLabel}</div>
          <div className="kpi-value">{formatCurrency(totals.totalSpentBudgeted)}</div>
          <div
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: 'var(--bg-subtle)',
              overflow: 'hidden',
              marginTop: 10,
            }}
          >
            <div
              style={{
                width: `${overallPercent}%`,
                height: '100%',
                borderRadius: 999,
                backgroundColor: getProgressColor(
                  totals.totalBudget > 0
                    ? (totals.totalSpentBudgeted / totals.totalBudget) * 100
                    : 0
                ),
              }}
            />
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">At Risk / Exceeded</div>
          <div
            className="kpi-value"
            style={{ color: totals.overBudgetCount > 0 ? 'var(--danger)' : 'var(--success)' }}
          >
            {totals.overBudgetCount}
          </div>
          <div className="kpi-meta">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>Categories at or over 100%</span>
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        <section className="card" aria-labelledby="category-form-title">
          <div className="card-header">
            <h2 id="category-form-title" className="card-title">
              {editingCategory
                ? isEditingDefault
                  ? `Set Budget: ${editingCategory.name}`
                  : 'Edit Category & Budget'
                : 'Add Category & Budget'}
            </h2>
            {editingCategory && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleCancelEdit}
                disabled={isSubmitting}
              >
                <X size={14} aria-hidden="true" />
                Cancel
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="category-name" className="form-label">
                Name
              </label>
              <input
                id="category-name"
                type="text"
                className="form-input"
                placeholder="e.g., Pet Care, Subscriptions"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={50}
                disabled={isSubmitting || isEditingDefault}
                required
              />
              {isEditingDefault && (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Default category name, color, and icon are shared globally. You can set a household budget below.
                </span>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="category-budget" className="form-label">
                Monthly Budget (₹, optional)
              </label>
              <input
                id="category-budget"
                type="number"
                className="form-input"
                placeholder="e.g., 5000 (leave empty for no limit)"
                value={budgetInput}
                onChange={(event) => setBudgetInput(event.target.value)}
                step="0.01"
                min="0"
                disabled={isSubmitting}
              />
            </div>

            {!isEditingDefault && (
              <>
                <div className="form-group">
                  <span className="form-label">Color</span>
                  <div className="color-swatches" role="radiogroup" aria-label="Category color">
                    {PRESET_COLORS.map((swatch) => {
                      const isSelected = color === swatch;
                      return (
                        <button
                          key={swatch}
                          type="button"
                          className={`color-swatch${isSelected ? ' selected' : ''}`}
                          style={{ backgroundColor: swatch }}
                          onClick={() => setColor(swatch)}
                          aria-label={`Select color ${swatch}`}
                          aria-checked={isSelected}
                          role="radio"
                          disabled={isSubmitting}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="form-group">
                  <span className="form-label">Icon (pick or type any emoji)</span>
                  <div className="emoji-picker" role="radiogroup" aria-label="Category icon">
                    {PRESET_EMOJIS.map((emoji) => {
                      const isSelected = icon === emoji;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          className={`emoji-btn${isSelected ? ' selected' : ''}`}
                          onClick={() => setIcon(emoji)}
                          aria-label={`Select icon ${emoji}`}
                          aria-checked={isSelected}
                          role="radio"
                          disabled={isSubmitting}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                    <input
                      type="text"
                      className="form-input"
                      value={icon}
                      onChange={(e) => setIcon(e.target.value)}
                      aria-label="Custom emoji"
                      placeholder="😀"
                      maxLength={8}
                      disabled={isSubmitting}
                      style={{ width: 64, textAlign: 'center', padding: '4px 6px', height: 36 }}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="form-group">
              <span className="form-label">Preview</span>
              <div>
                <CategoryBadge
                  name={name.trim() || 'Category Preview'}
                  color={color}
                  icon={icon}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                {editingCategory ? (
                  <>
                    <Pencil size={15} aria-hidden="true" />
                    {isSubmitting ? 'Saving...' : 'Save Changes'}
                  </>
                ) : (
                  <>
                    <Plus size={15} aria-hidden="true" />
                    {isSubmitting ? 'Creating...' : 'Add Category'}
                  </>
                )}
              </button>
              {editingCategory && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleCancelEdit}
                  disabled={isSubmitting}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card" aria-labelledby="categories-budget-list-title">
          <div className="card-header">
            <h2 id="categories-budget-list-title" className="card-title">
              Categories & Monthly Budgets ({sortedCategories.length})
            </h2>
          </div>

          {sortedCategories.length === 0 ? (
            <div className="empty-state" style={{ padding: '24px 12px' }}>
              No categories available yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {sortedCategories.map((category) => {
                const isDef = isDefaultCategory(category);
                const budget = category.budget != null && category.budget > 0 ? Number(category.budget) : null;
                const spent = Number(category.spent ?? 0);
                const pct = budget ? (spent / budget) * 100 : 0;
                const remaining = budget !== null ? budget - spent : 0;
                const barColor = getProgressColor(pct);
                const isEditing = editingCategory?.id === category.id;

                return (
                  <div
                    key={category.id}
                    style={{
                      border: isEditing
                        ? '1px solid var(--primary)'
                        : '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-md)',
                      padding: 14,
                      backgroundColor: isEditing ? 'var(--primary-soft)' : 'var(--bg-surface)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CategoryBadge
                          name={category.name}
                          color={category.color}
                          icon={category.icon}
                        />
                        {isDef && <span className="role-badge">Default</span>}
                        {!isDef && (
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {category.expense_count ?? 0} expense{(category.expense_count ?? 0) === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleStartEdit(category)}
                          aria-label={isDef ? `Set budget for ${category.name}` : `Edit ${category.name}`}
                        >
                          <Pencil size={13} aria-hidden="true" />
                          <span>{isDef ? (budget ? 'Edit Budget' : 'Set Budget') : 'Edit'}</span>
                        </button>
                        {!isDef && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => openDeleteModal(category)}
                            aria-label={`Delete ${category.name}`}
                            title="Delete category"
                            style={{ color: 'var(--danger)' }}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {budget !== null ? (
                      <div style={{ marginTop: 10 }}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 12,
                            marginBottom: 5,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span>
                            <strong>{formatCurrency(spent)}</strong> spent of{' '}
                            <strong>{formatCurrency(budget)}</strong>
                          </span>
                          <span style={{ color: barColor, fontWeight: 600 }}>
                            {pct.toFixed(0)}%{' '}
                            {remaining >= 0
                              ? `(${formatCurrency(remaining)} left)`
                              : `(${formatCurrency(Math.abs(remaining))} over)`}
                          </span>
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
                              transition: 'width 200ms ease',
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div
                        style={{
                          marginTop: 8,
                          fontSize: 12,
                          color: 'var(--text-muted)',
                        }}
                      >
                        No monthly budget set · {formatCurrency(spent)} spent in {periodLabel}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {deleteTarget && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!isDeleting) setDeleteTarget(null);
          }}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-category-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="delete-category-title">Delete "{deleteTarget.name}"</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body" style={{ padding: 20 }}>
              <p style={{ margin: '0 0 14px', fontSize: 14, color: 'var(--text-muted)' }}>
                {(deleteTarget.expense_count ?? 0) > 0
                  ? `${deleteTarget.expense_count} expense(s) are currently tagged to "${deleteTarget.name}". Choose where to reassign them:`
                  : `No expenses are currently tagged to "${deleteTarget.name}".`}
              </p>

              {(deleteTarget.expense_count ?? 0) > 0 && (
                <div className="form-group">
                  <label htmlFor="reassign-category" className="form-label">
                    Reassign expenses to
                  </label>
                  <select
                    id="reassign-category"
                    className="form-select"
                    value={reassignTo}
                    onChange={(e) => setReassignTo(e.target.value)}
                    disabled={isDeleting}
                  >
                    <option value="">Leave Uncategorized</option>
                    {reassignOptions.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.icon ? `${cat.icon} ` : ''}
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div
              className="modal-footer"
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 10,
                padding: '14px 20px',
                borderTop: '1px solid var(--border-color)',
              }}
            >
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleConfirmDelete()}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Delete Category'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
