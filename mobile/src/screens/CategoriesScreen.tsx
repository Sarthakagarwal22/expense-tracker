import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  YearMonthFilter,
  getCurrentSalaryYearMonth,
  getYearMonthDateRange,
} from '../components/YearMonthFilter';
import { BudgetListSkeleton } from '../components/Skeleton';
import { WebPullToRefresh } from '../components/WebPullToRefresh';
import { categoriesApi } from '../services/api';
import { showAlert } from '../services/dialog';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { getCategoryBadgeColors } from '../utils/badgeColors';
import type { Category, Household } from '../types';

export interface CategoriesScreenProps {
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
];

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
];

function isDefaultCategory(category: Category): boolean {
  return Boolean(
    category.is_default ||
      (category.household_id == null && category.created_by === null)
  );
}

function getProgressColor(percent: number): string {
  if (percent >= 100) return '#dc2626';
  if (percent >= 80) return '#d97706';
  return '#16a34a';
}

function formatCurrency(value: number): string {
  const num = Number(value) || 0;
  const formatted = Math.abs(num).toLocaleString('en-IN', {
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { error?: string } | undefined;
    if (data?.error) return data.error;
    if (error.message) return error.message;
  }
  return error instanceof Error ? error.message : fallback;
}

/**
 * Budget & Category management screen:
 * - Set/edit recurring monthly budgets for default and custom categories
 * - Create/edit custom categories (name, color, icon, optional budget)
 * - Delete custom categories with expense reassignment modal
 */
export const CategoriesScreen: React.FC<CategoriesScreenProps> = ({
  household,
  categories,
  onRefresh,
}) => {
  const [selectedYear, setSelectedYear] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().year)
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().month)
  );
  const [budgetCategories, setBudgetCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const keyboardHeight = useKeyboardHeight();
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [icon, setIcon] = useState(PRESET_EMOJIS[0]);
  const [budgetInput, setBudgetInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formVisible, setFormVisible] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [reassignToId, setReassignToId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  const dateRange = useMemo(
    () => getYearMonthDateRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const requestIdRef = useRef(0);

  const loadPeriodCategories = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!household) {
      setBudgetCategories(categories);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await categoriesApi.list(household.id, dateRange);
      if (requestId === requestIdRef.current) {
        setBudgetCategories(list);
      }
    } catch {
      if (requestId === requestIdRef.current) {
        setBudgetCategories(categories);
      }
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [household, dateRange, categories]);

  useEffect(() => {
    void loadPeriodCategories();
  }, [loadPeriodCategories]);

  const activeCategories =
    budgetCategories.length > 0 ? budgetCategories : categories;

  const isEditingDefault = editingCategory
    ? isDefaultCategory(editingCategory)
    : false;

  const totals = useMemo(() => {
    let totalBudget = 0;
    let totalSpentBudgeted = 0;
    let atRisk = 0;
    for (const c of activeCategories) {
      const b = Number(c.budget ?? 0);
      const s = Number(c.spent ?? 0);
      if (b > 0) {
        totalBudget += b;
        totalSpentBudgeted += s;
        if (s >= b) atRisk += 1;
      }
    }
    return { totalBudget, totalSpentBudgeted, atRisk };
  }, [activeCategories]);

  const sortedCategories = useMemo(() => {
    return [...activeCategories].sort((a, b) => {
      const aHas = a.budget != null && a.budget > 0;
      const bHas = b.budget != null && b.budget > 0;
      if (aHas && !bHas) return -1;
      if (!aHas && bHas) return 1;
      const aSpent = Number(a.spent ?? 0);
      const bSpent = Number(b.spent ?? 0);
      if (aHas && bHas) {
        const pctDiff =
          bSpent / Number(b.budget) - aSpent / Number(a.budget);
        if (Math.abs(pctDiff) > 0.0001) return pctDiff;
        if (bSpent !== aSpent) return bSpent - aSpent;
        return a.name.localeCompare(b.name);
      }
      if (bSpent !== aSpent) return bSpent - aSpent;
      return a.name.localeCompare(b.name);
    });
  }, [activeCategories]);

  const reassignOptions = useMemo(() => {
    if (!deleteTarget) return [];
    return activeCategories.filter((c) => c.id !== deleteTarget.id);
  }, [activeCategories, deleteTarget]);

  const openCreateForm = () => {
    setEditingCategory(null);
    setName('');
    setColor(PRESET_COLORS[0]);
    setIcon(PRESET_EMOJIS[0]);
    setBudgetInput('');
    setFormVisible(true);
  };

  const openEditForm = (category: Category) => {
    setEditingCategory(category);
    setName(category.name);
    setColor(category.color || PRESET_COLORS[0]);
    setIcon(category.icon || PRESET_EMOJIS[0]);
    setBudgetInput(
      category.budget != null && category.budget > 0
        ? String(category.budget)
        : ''
    );
    setFormVisible(true);
  };

  const handleSave = async () => {
    const trimmedBudget = budgetInput.trim();
    let budgetValue: number | null | undefined = editingCategory ? null : undefined;
    if (trimmedBudget) {
      const parsed = Number(trimmedBudget);
      if (!Number.isFinite(parsed) || parsed < 0) {
        showAlert('Invalid Budget', 'Enter a valid non-negative number.');
        return;
      }
      budgetValue = parsed === 0 ? null : Math.round(parsed * 100) / 100;
    }

    const trimmedName = name.trim();
    if (!isEditingDefault && !trimmedName) {
      showAlert('Validation Error', 'Category name is required.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingCategory) {
        if (isEditingDefault) {
          await categoriesApi.setBudget(editingCategory.id, {
            householdId: household?.id,
            amount: budgetValue ?? null,
          });
        } else {
          await categoriesApi.update(editingCategory.id, {
            householdId: household?.id,
            name: trimmedName,
            color,
            icon,
            budget: budgetValue ?? null,
          });
        }
      } else {
        await categoriesApi.create({
          householdId: household?.id,
          name: trimmedName,
          color,
          icon,
          budget: budgetValue ?? null,
        });
      }
      setFormVisible(false);
      await onRefresh();
    } catch (error) {
      showAlert('Error', getErrorMessage(error, 'Failed to save changes.'));
    } finally {
      setSubmitting(false);
    }
  };

  const openDeleteModal = (category: Category) => {
    setDeleteTarget(category);
    const otherCat = categories.find(
      (c) => c.id !== category.id && c.name.toLowerCase() === 'miscellaneous'
    );
    setReassignToId(otherCat ? otherCat.id : null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await categoriesApi.remove(deleteTarget.id, reassignToId);
      setDeleteTarget(null);
      await onRefresh();
    } catch (error) {
      showAlert('Delete Failed', getErrorMessage(error, 'Could not delete category.'));
    } finally {
      setDeleting(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      await loadPeriodCategories();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>Budget</Text>
            <Text style={styles.subtitle}>
              {household ? `${household.name} · Monthly limits` : 'Monthly limits'}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={openCreateForm}
            activeOpacity={0.85}
          >
            <Text style={styles.addBtnText}>+ Category</Text>
          </TouchableOpacity>
        </View>
        <View style={styles.filterWrap}>
          <YearMonthFilter
            year={selectedYear}
            month={selectedMonth}
            onChangeYear={setSelectedYear}
            onChangeMonth={setSelectedMonth}
          />
        </View>
      </View>

      <WebPullToRefresh refreshing={refreshing} onRefresh={handleRefresh}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor="#818cf8"
          />
        }
      >
        {loading || refreshing ? (
          <BudgetListSkeleton />
        ) : (
          <>
        <View style={styles.summaryCard}>
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>Monthly Budget</Text>
            <Text style={styles.summaryValue}>
              {formatCurrency(totals.totalBudget)}
            </Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>Spent (Budgeted)</Text>
            <Text style={styles.summaryValue}>
              {formatCurrency(totals.totalSpentBudgeted)}
            </Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>Exceeded</Text>
            <Text
              style={[
                styles.summaryValue,
                { color: totals.atRisk > 0 ? '#dc2626' : '#16a34a' },
              ]}
            >
              {totals.atRisk}
            </Text>
          </View>
        </View>

        {sortedCategories.map((category) => {
          const isDef = isDefaultCategory(category);
          const budget =
            category.budget != null && category.budget > 0
              ? Number(category.budget)
              : null;
          const spent = Number(category.spent ?? 0);
          const pct = budget ? (spent / budget) * 100 : 0;
          const remaining = budget !== null ? budget - spent : 0;
          const barColor = getProgressColor(pct);

          return (
            <View key={category.id} style={styles.card}>
              <View style={styles.cardTop}>
                <View style={styles.cardTitleWrap}>
                  <View
                    style={[
                      styles.iconDot,
                      {
                        ...getCategoryBadgeColors(category.color),
                        borderWidth: 1.5,
                      },
                    ]}
                  >
                    <Text style={styles.iconEmoji}>{category.icon || '📦'}</Text>
                  </View>
                  <View style={styles.nameCol}>
                    <Text style={styles.catName}>{category.name}</Text>
                    <Text style={styles.catMeta}>
                      {isDef
                        ? 'Default category'
                        : `${category.expense_count ?? 0} expense${
                            (category.expense_count ?? 0) === 1 ? '' : 's'
                          }`}
                    </Text>
                  </View>
                </View>

                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    style={styles.actionPill}
                    onPress={() => openEditForm(category)}
                  >
                    <Text style={styles.actionPillText}>
                      {isDef ? (budget ? 'Budget' : '+ Budget') : 'Edit'}
                    </Text>
                  </TouchableOpacity>
                  {!isDef ? (
                    <TouchableOpacity
                      style={[styles.actionPill, styles.deletePill]}
                      onPress={() => openDeleteModal(category)}
                    >
                      <Text style={styles.deletePillText}>Delete</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>

              {budget !== null ? (
                <View style={styles.progressSection}>
                  <View style={styles.progressMetaRow}>
                    <Text style={styles.progressText}>
                      <Text style={styles.bold}>{formatCurrency(spent)}</Text> of{' '}
                      {formatCurrency(budget)}
                    </Text>
                    <Text style={[styles.pctText, { color: barColor }]}>
                      {pct.toFixed(0)}%{' '}
                      {remaining >= 0
                        ? `(${formatCurrency(remaining)} left)`
                        : `(${formatCurrency(Math.abs(remaining))} over)`}
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${Math.min(100, pct)}%`,
                          backgroundColor: barColor,
                        },
                      ]}
                    />
                  </View>
                </View>
              ) : (
                <Text style={styles.noBudgetText}>
                  No budget set · {formatCurrency(spent)} spent in period
                </Text>
              )}
            </View>
          );
        })}
          </>
        )}
      </ScrollView>
      </WebPullToRefresh>

      {/* Create / Edit Category & Budget Modal */}
      <Modal
        visible={formVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFormVisible(false)}
      >
        <View
          style={[
            styles.modalBackdrop,
            keyboardHeight > 0 && { paddingBottom: keyboardHeight },
          ]}
        >
          <View
            style={[
              styles.modalSheet,
              keyboardHeight > 0 && {
                maxHeight: '85%',
                paddingBottom: 12,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingCategory
                  ? isEditingDefault
                    ? `Budget: ${editingCategory.name}`
                    : 'Edit Category & Budget'
                  : 'New Category & Budget'}
              </Text>
              <TouchableOpacity onPress={() => setFormVisible(false)}>
                <Text style={styles.modalClose}>Close</Text>
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              {!isEditingDefault ? (
                <>
                  <Text style={styles.fieldLabel}>Name</Text>
                  <TextInput
                    style={styles.input}
                    value={name}
                    onChangeText={setName}
                    placeholder="e.g. Pet Care, Subscriptions"
                    placeholderTextColor="#64748b"
                    maxLength={50}
                  />
                </>
              ) : (
                <Text style={styles.defaultNote}>
                  Default category name, color, and icon are shared globally. Set
                  your household's monthly budget below.
                </Text>
              )}

              <Text style={styles.fieldLabel}>Monthly Budget (₹, optional)</Text>
              <TextInput
                style={styles.input}
                value={budgetInput}
                onChangeText={setBudgetInput}
                placeholder="e.g. 5000 (blank = no limit)"
                placeholderTextColor="#64748b"
                keyboardType="decimal-pad"
              />

              {!isEditingDefault ? (
                <>
                  <Text style={styles.fieldLabel}>Color</Text>
                  <View style={styles.swatchRow}>
                    {PRESET_COLORS.map((hex) => (
                      <TouchableOpacity
                        key={hex}
                        style={[
                          styles.swatch,
                          { backgroundColor: hex },
                          color === hex && styles.swatchSelected,
                        ]}
                        onPress={() => setColor(hex)}
                      />
                    ))}
                  </View>

                  <Text style={styles.fieldLabel}>Icon (pick or type any emoji)</Text>
                  <View style={styles.emojiRow}>
                    {PRESET_EMOJIS.map((em) => (
                      <TouchableOpacity
                        key={em}
                        style={[
                          styles.emojiBtn,
                          icon === em && styles.emojiBtnSelected,
                        ]}
                        onPress={() => setIcon(em)}
                      >
                        <Text style={styles.emojiChoice}>{em}</Text>
                      </TouchableOpacity>
                    ))}
                    <TextInput
                      style={styles.emojiInput}
                      value={icon}
                      onChangeText={setIcon}
                      placeholder="😀"
                      placeholderTextColor="#64748b"
                      maxLength={8}
                      accessibilityLabel="Custom emoji"
                    />
                  </View>
                </>
              ) : null}

              <TouchableOpacity
                style={[styles.saveBtn, submitting && styles.btnDisabled]}
                onPress={() => void handleSave()}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.saveBtnText}>
                    {editingCategory ? 'Save Changes' : 'Create Category'}
                  </Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Delete Category + Reassign Expenses Modal */}
      <Modal
        visible={deleteTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Delete &quot;{deleteTarget?.name}&quot;
              </Text>
              <TouchableOpacity
                onPress={() => !deleting && setDeleteTarget(null)}
              >
                <Text style={styles.modalClose}>Close</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.defaultNote}>
              {(deleteTarget?.expense_count ?? 0) > 0
                ? `${deleteTarget?.expense_count} expense(s) are tagged to this category. Pick where to reassign them:`
                : 'No expenses are currently tagged to this category.'}
            </Text>

            {(deleteTarget?.expense_count ?? 0) > 0 ? (
              <FlatList
                style={styles.reassignList}
                data={[
                  { id: -1, name: 'Leave Uncategorized', icon: '📦', color: '#94a3b8' },
                  ...reassignOptions,
                ]}
                keyExtractor={(item) => String(item.id)}
                renderItem={({ item }) => {
                  const isUncat = item.id === -1;
                  const selected = isUncat
                    ? reassignToId === null
                    : reassignToId === item.id;
                  return (
                    <TouchableOpacity
                      style={[
                        styles.reassignRow,
                        selected && styles.reassignRowSelected,
                      ]}
                      onPress={() => setReassignToId(isUncat ? null : item.id)}
                    >
                      <Text style={styles.reassignText}>
                        {item.icon ? `${item.icon}  ` : ''}
                        {item.name}
                      </Text>
                      {selected ? <Text style={styles.checkmark}>✓</Text> : null}
                    </TouchableOpacity>
                  );
                }}
              />
            ) : null}

            <View style={styles.deleteFooter}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmDeleteBtn, deleting && styles.btnDisabled]}
                onPress={() => void handleConfirmDelete()}
                disabled={deleting}
              >
                {deleting ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.saveBtnText}>Delete Category</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1f2937',
    backgroundColor: '#0b1120',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  filterWrap: {
    marginTop: 10,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#f8fafc',
  },
  subtitle: {
    fontSize: 13,
    color: '#94a3b8',
    marginTop: 2,
  },
  addBtn: {
    backgroundColor: '#818cf8',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  addBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13,
  },
  container: {
    padding: 16,
    paddingBottom: 32,
    gap: 12,
  },
  summaryCard: {
    flexDirection: 'row',
    backgroundColor: '#111827',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 14,
    alignItems: 'center',
  },
  summaryCol: {
    flex: 1,
    alignItems: 'center',
  },
  summaryDivider: {
    width: 1,
    height: 32,
    backgroundColor: '#1e293b',
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94a3b8',
    textAlign: 'center',
  },
  summaryValue: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
    marginTop: 3,
  },
  card: {
    backgroundColor: '#111827',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 14,
    gap: 10,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconDot: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconEmoji: {
    fontSize: 18,
  },
  nameCol: {
    flex: 1,
  },
  catName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
  },
  catMeta: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  actionPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1e1b4b',
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#818cf8',
  },
  deletePill: {
    backgroundColor: '#450a0a',
  },
  deletePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#f87171',
  },
  progressSection: {
    gap: 6,
  },
  progressMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressText: {
    fontSize: 12,
    color: '#94a3b8',
  },
  bold: {
    fontWeight: '700',
    color: '#f8fafc',
  },
  pctText: {
    fontSize: 12,
    fontWeight: '700',
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#1e293b',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  noBudgetText: {
    fontSize: 12,
    color: '#94a3b8',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    paddingBottom: 28,
    maxHeight: '82%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#f8fafc',
  },
  modalClose: {
    fontSize: 14,
    fontWeight: '600',
    color: '#818cf8',
  },
  defaultNote: {
    fontSize: 13,
    color: '#94a3b8',
    marginBottom: 12,
    lineHeight: 19,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#cbd5e1',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#f8fafc',
    backgroundColor: '#0b1120',
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchSelected: {
    borderColor: '#0f172a',
  },
  emojiRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  emojiBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1120',
  },
  emojiBtnSelected: {
    borderColor: '#818cf8',
    backgroundColor: '#1e1b4b',
  },
  emojiChoice: {
    fontSize: 18,
  },
  emojiInput: {
    width: 54,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#111827',
    textAlign: 'center',
    fontSize: 18,
    color: '#f8fafc',
  },
  saveBtn: {
    backgroundColor: '#818cf8',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 20,
  },
  saveBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 15,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  reassignList: {
    maxHeight: 220,
    marginBottom: 14,
  },
  reassignRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 4,
    backgroundColor: '#0b1120',
  },
  reassignRowSelected: {
    backgroundColor: '#1e1b4b',
    borderWidth: 1,
    borderColor: '#4338ca',
  },
  reassignText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
  },
  checkmark: {
    fontSize: 15,
    fontWeight: '700',
    color: '#818cf8',
  },
  deleteFooter: {
    flexDirection: 'row',
    gap: 10,
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#1e293b',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#cbd5e1',
  },
  confirmDeleteBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: '#dc2626',
  },
});
