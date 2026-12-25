import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { categoriesApi } from '../services/api';
import type { Category, Expense, ExpensePayload, HouseholdMember } from '../types';

export interface ExpenseFormModalProps {
  isOpen: boolean;
  householdId: number;
  members: HouseholdMember[];
  categories: Category[];
  initialExpense?: Expense | null;
  currentUserId: number;
  enableContributors?: boolean;
  onClose: () => void;
  onSave: (payload: ExpensePayload, existingId?: number) => Promise<void>;
  onCategoryCreated?: (category: Category) => void;
}

interface ContributorDraft {
  included: boolean;
  amount: string;
}

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toCents(value: number): number {
  return Math.round(value * 100);
}

function fromCents(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function formatCurrency(value: number): string {
  return `₹${value.toFixed(2)}`;
}

function buildInitialContributors(
  members: HouseholdMember[],
  initialExpense: Expense | null | undefined,
  currentUserId: number
): Record<number, ContributorDraft> {
  const drafts: Record<number, ContributorDraft> = {};

  if (initialExpense) {
    const existingMap = new Map(
      initialExpense.contributors.map((contributor) => [contributor.user_id, contributor.amount])
    );

    for (const member of members) {
      const existingAmount = existingMap.get(member.id);
      drafts[member.id] =
        existingAmount !== undefined
          ? { included: true, amount: String(existingAmount) }
          : { included: false, amount: '' };
    }
    return drafts;
  }

  const hasCurrentUser = members.some((member) => member.id === currentUserId);
  const defaultMemberId = hasCurrentUser ? currentUserId : members[0]?.id;

  for (const member of members) {
    drafts[member.id] = {
      included: member.id === defaultMemberId,
      amount: '',
    };
  }

  return drafts;
}

function extractErrorMessage(err: unknown): string {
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
  return 'Failed to save expense. Please try again.';
}

/** Modal dialog for creating or editing a household expense with multi-contributor splits. */
export function ExpenseFormModal({
  isOpen,
  householdId,
  members,
  categories,
  initialExpense,
  currentUserId,
  enableContributors = true,
  onClose,
  onSave,
  onCategoryCreated,
}: ExpenseFormModalProps) {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(getTodayDateString);
  const [categoryId, setCategoryId] = useState('');
  const [localCategories, setLocalCategories] = useState<Category[]>(categories);
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatBudget, setNewCatBudget] = useState('');
  const [newCatColor, setNewCatColor] = useState('#6366f1');
  const [newCatIcon, setNewCatIcon] = useState('📦');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [contributors, setContributors] = useState<Record<number, ContributorDraft>>({});
  const [splitsManuallyEdited, setSplitsManuallyEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isEditing = Boolean(initialExpense);

  useEffect(() => {
    setLocalCategories(categories);
  }, [categories]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setDescription(initialExpense?.description ?? '');
    setAmount(initialExpense ? String(initialExpense.amount) : '');
    setDate(initialExpense?.date ? initialExpense.date.slice(0, 10) : getTodayDateString());
    setCategoryId(
      initialExpense?.category_id != null ? String(initialExpense.category_id) : ''
    );
    setShowNewCategory(false);
    setNewCatName('');
    setNewCatBudget('');
    setNewCatColor('#6366f1');
    setNewCatIcon('📦');
    setCreatingCategory(false);
    setContributors(buildInitialContributors(members, initialExpense, currentUserId));
    setSplitsManuallyEdited(Boolean(initialExpense));
    setError(null);
    setIsSubmitting(false);
  }, [isOpen, initialExpense, members, currentUserId]);

  const handleQuickCreateCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setError('Enter a name for the new category.');
      return;
    }
    let parsedBudget: number | null = null;
    if (newCatBudget.trim()) {
      const b = Number(newCatBudget);
      if (!Number.isFinite(b) || b <= 0) {
        setError('Budget must be a positive number.');
        return;
      }
      parsedBudget = Math.round(b * 100) / 100;
    }
    setError(null);
    setCreatingCategory(true);
    try {
      const created = await categoriesApi.create({
        householdId,
        name: trimmed,
        color: newCatColor,
        icon: newCatIcon.trim() || '📦',
        budget: parsedBudget,
      });
      setLocalCategories((prev) => [...prev, created]);
      setCategoryId(String(created.id));
      setShowNewCategory(false);
      setNewCatName('');
      setNewCatBudget('');
      setNewCatIcon('📦');
      onCategoryCreated?.(created);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setCreatingCategory(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const parsedTotal = useMemo(() => {
    const val = Number(amount);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [amount]);

  const contributorSum = useMemo(() => {
    let sumCents = 0;
    for (const member of members) {
      const draft = contributors[member.id];
      if (!draft?.included) {
        continue;
      }
      const val = Number(draft.amount);
      if (Number.isFinite(val) && val > 0) {
        sumCents += toCents(val);
      }
    }
    return fromCents(sumCents);
  }, [members, contributors]);

  if (!isOpen) {
    return null;
  }

  const handleAmountChange = (nextAmount: string) => {
    setAmount(nextAmount);
    setError(null);

    if (!splitsManuallyEdited) {
      const includedMemberIds = members
        .filter((member) => contributors[member.id]?.included)
        .map((member) => member.id);

      if (includedMemberIds.length === 1) {
        const onlyMemberId = includedMemberIds[0];
        setContributors((prev) => ({
          ...prev,
          [onlyMemberId]: {
            included: true,
            amount: nextAmount,
          },
        }));
      }
    }
  };

  const handleToggleContributor = (memberId: number, checked: boolean) => {
    setError(null);
    setSplitsManuallyEdited(true);
    setContributors((prev) => ({
      ...prev,
      [memberId]: {
        included: checked,
        amount: checked ? prev[memberId]?.amount ?? '' : '',
      },
    }));
  };

  const handleContributorAmountChange = (memberId: number, value: string) => {
    setError(null);
    setSplitsManuallyEdited(true);
    setContributors((prev) => ({
      ...prev,
      [memberId]: {
        included: true,
        amount: value,
      },
    }));
  };

  const handleSplitEqually = () => {
    const total = Number(amount);
    if (!Number.isFinite(total) || total <= 0) {
      setError('Enter a valid positive total amount before splitting equally.');
      return;
    }

    const selectedMembers = members.filter((member) => contributors[member.id]?.included);
    if (selectedMembers.length === 0) {
      setError('Select at least one contributor to split the amount.');
      return;
    }

    const totalCents = toCents(total);
    const count = selectedMembers.length;
    const baseCents = Math.floor(totalCents / count);
    const remainderCents = totalCents - baseCents * count;

    setContributors((prev) => {
      const next = { ...prev };
      selectedMembers.forEach((member, index) => {
        const shareCents = index === 0 ? baseCents + remainderCents : baseCents;
        next[member.id] = {
          included: true,
          amount: fromCents(shareCents).toFixed(2),
        };
      });
      return next;
    });

    setSplitsManuallyEdited(true);
    setError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedDescription = description.trim();
    if (!trimmedDescription) {
      setError('Description is required.');
      return;
    }

    const parsedAmount = Number(amount);
    if (!amount.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Amount must be a positive number.');
      return;
    }

    const trimmedDate = date.trim();
    if (!trimmedDate) {
      setError('Date is required.');
      return;
    }

    const totalCents = toCents(parsedAmount);
    const payload: ExpensePayload = {
      householdId,
      description: trimmedDescription,
      amount: fromCents(totalCents),
      date: trimmedDate,
      categoryId: categoryId ? Number(categoryId) : null,
    };

    if (enableContributors) {
      const selectedContributors: { user_id: number; amount: number }[] = [];
      for (const member of members) {
        const draft = contributors[member.id];
        if (!draft?.included) {
          continue;
        }
        const contribAmount = Number(draft.amount);
        if (!draft.amount.trim() || !Number.isFinite(contribAmount) || contribAmount <= 0) {
          setError(`Enter a positive contribution amount for ${member.name}.`);
          return;
        }
        selectedContributors.push({
          user_id: member.id,
          amount: fromCents(toCents(contribAmount)),
        });
      }

      if (selectedContributors.length === 0) {
        setError('Select at least one contributor.');
        return;
      }

      const sumCents = selectedContributors.reduce((sum, item) => sum + toCents(item.amount), 0);
      if (Math.abs(sumCents - totalCents) > 1) {
        setError(
          `Contributor amounts (${formatCurrency(fromCents(sumCents))}) must equal the total amount (${formatCurrency(fromCents(totalCents))}).`
        );
        return;
      }

      payload.contributors = selectedContributors;
    }

    setIsSubmitting(true);
    try {
      await onSave(payload, initialExpense?.id);
      onClose();
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const diffCents = toCents(parsedTotal) - toCents(contributorSum);
  const isBalanced = parsedTotal > 0 && Math.abs(diffCents) <= 1;

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="expense-modal-title">{isEditing ? 'Edit Expense' : 'Add Expense'}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close modal"
            disabled={isSubmitting}
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="modal-body">
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}

            <div className="form-group">
              <label className="form-label" htmlFor="expense-description">
                Description
              </label>
              <input
                id="expense-description"
                type="text"
                className="form-input"
                placeholder="e.g. Weekly groceries"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value);
                  setError(null);
                }}
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="expense-amount">
                  Amount (₹)
                </label>
                <input
                  id="expense-amount"
                  type="number"
                  className="form-input"
                  placeholder="0.00"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(event) => handleAmountChange(event.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="expense-date">
                  Date
                </label>
                <input
                  id="expense-date"
                  type="date"
                  className="form-input"
                  value={date}
                  onChange={(event) => {
                    setDate(event.target.value);
                    setError(null);
                  }}
                  disabled={isSubmitting}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <label className="form-label" htmlFor="expense-category" style={{ marginBottom: 0 }}>
                  Category
                </label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowNewCategory((prev) => !prev)}
                  disabled={isSubmitting}
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>{showNewCategory ? 'Close' : 'New Category'}</span>
                </button>
              </div>
              <select
                id="expense-category"
                className="form-select"
                value={categoryId}
                onChange={(event) => {
                  setCategoryId(event.target.value);
                  setError(null);
                }}
                disabled={isSubmitting}
              >
                <option value="">Uncategorized</option>
                {localCategories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.icon ? `${category.icon} ` : ''}
                    {category.name}
                  </option>
                ))}
              </select>

              {showNewCategory && (
                <div
                  style={{
                    marginTop: 8,
                    padding: 12,
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-page)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div className="form-row">
                    <input
                      type="text"
                      className="form-input"
                      placeholder="New category name"
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      disabled={creatingCategory}
                      maxLength={50}
                    />
                    <input
                      type="number"
                      className="form-input"
                      placeholder="Budget ₹ (optional)"
                      value={newCatBudget}
                      onChange={(e) => setNewCatBudget(e.target.value)}
                      disabled={creatingCategory}
                      min="1"
                      step="0.01"
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="emoji-picker" role="radiogroup" aria-label="New category emoji">
                      {['🍔', '🚗', '💡', '🎬', '🛍️', '🛒', '💊', '🏠', '✈️', '☕', '🐾', '📦'].map(
                        (emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            className={`emoji-btn${newCatIcon === emoji ? ' selected' : ''}`}
                            onClick={() => setNewCatIcon(emoji)}
                            aria-label={`Select emoji ${emoji}`}
                            aria-checked={newCatIcon === emoji}
                            role="radio"
                            disabled={creatingCategory}
                            style={{ width: 32, height: 32, fontSize: 16 }}
                          >
                            {emoji}
                          </button>
                        )
                      )}
                      <input
                        type="text"
                        className="form-input"
                        value={newCatIcon}
                        onChange={(e) => setNewCatIcon(e.target.value)}
                        aria-label="Custom emoji"
                        placeholder="Emoji"
                        maxLength={8}
                        disabled={creatingCategory}
                        style={{ width: 64, textAlign: 'center', padding: '4px 6px', height: 32 }}
                      />
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 6 }}>
                      {['#6366f1', '#f97316', '#22c55e', '#ef4444', '#3b82f6', '#ec4899'].map(
                        (hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setNewCatColor(hex)}
                            aria-label={`Color ${hex}`}
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: '999px',
                              border:
                                newCatColor === hex
                                  ? '2px solid var(--text-main)'
                                  : '2px solid transparent',
                              backgroundColor: hex,
                              cursor: 'pointer',
                            }}
                          />
                        )
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleQuickCreateCategory()}
                      disabled={creatingCategory}
                    >
                      {creatingCategory ? 'Creating...' : 'Create & Select'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {enableContributors && (
            <div className="form-group">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  marginBottom: '6px',
                }}
              >
                <span className="form-label">Contributors</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSplitEqually}
                  disabled={isSubmitting}
                >
                  Split Equally
                </button>
              </div>

              <div
                style={{
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  padding: '10px 12px',
                  backgroundColor: 'var(--bg-page)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                {members.length === 0 ? (
                  <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
                    No household members available.
                  </span>
                ) : (
                  members.map((member) => {
                    const draft = contributors[member.id] ?? { included: false, amount: '' };
                    const inputId = `contributor-amount-${member.id}`;
                    const checkboxId = `contributor-check-${member.id}`;

                    return (
                      <div
                        key={member.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                        }}
                      >
                        <label
                          htmlFor={checkboxId}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '13px',
                            fontWeight: 500,
                            color: 'var(--text-main)',
                            cursor: 'pointer',
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <input
                            id={checkboxId}
                            type="checkbox"
                            checked={draft.included}
                            onChange={(event) =>
                              handleToggleContributor(member.id, event.target.checked)
                            }
                            disabled={isSubmitting}
                          />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {member.name}
                            {member.id === currentUserId ? ' (You)' : ''}
                          </span>
                        </label>

                        <input
                          id={inputId}
                          type="number"
                          className="form-input"
                          style={{ width: '120px', textAlign: 'right' }}
                          placeholder="0.00"
                          step="0.01"
                          min="0.01"
                          aria-label={`Contribution amount for ${member.name}`}
                          value={draft.amount}
                          onChange={(event) =>
                            handleContributorAmountChange(member.id, event.target.value)
                          }
                          disabled={!draft.included || isSubmitting}
                        />
                      </div>
                    );
                  })
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  marginTop: '6px',
                  fontSize: '12px',
                  color: isBalanced
                    ? 'var(--success)'
                    : parsedTotal > 0 && diffCents !== 0
                      ? 'var(--danger)'
                      : 'var(--text-muted)',
                }}
              >
                <span>
                  Contributors sum: <strong>{formatCurrency(contributorSum)}</strong> / Total:{' '}
                  <strong>{formatCurrency(parsedTotal)}</strong>
                </span>
                {parsedTotal > 0 && (
                  <span>
                    {isBalanced
                      ? 'Matched'
                      : diffCents > 0
                        ? `${formatCurrency(fromCents(diffCents))} remaining`
                        : `${formatCurrency(fromCents(Math.abs(diffCents)))} over`}
                  </span>
                )}
              </div>
            </div>
            )}
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
              {isSubmitting ? 'Saving...' : isEditing ? 'Save Changes' : 'Add Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
