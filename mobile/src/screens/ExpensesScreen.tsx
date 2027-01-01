import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ExpenseCard } from '../components/ExpenseCard';
import { ExpensesListSkeleton } from '../components/Skeleton';
import { WebPullToRefresh } from '../components/WebPullToRefresh';
import {
  YearMonthFilter,
  getCurrentSalaryYearMonth,
  getYearMonthDateRange,
} from '../components/YearMonthFilter';
import { getSalaryMonthForDate } from '../../../shared/salaryMonth';
import {
  cacheExpenses,
  expensesApi,
  getCachedExpenses,
  getPendingExpenses,
  syncPendingExpenses,
} from '../services/api';
import { showAlert } from '../services/dialog';
import { formatSignedInr } from '../utils/formatCurrency';
import type { Expense, Household } from '../types';

export interface ExpensesScreenProps {
  household: Household | null;
  onOpenExpense: (expenseId: number) => void;
  onEditExpense?: (expense: Expense) => void;
  onExpenseDeleted?: () => void;
  onAddExpense: () => void;
  refreshKey?: number;
}

const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 20;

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

interface ExpenseMonthSection {
  key: string;
  title: string;
  subtotal: number;
  data: Expense[];
}

function getMonthKeyAndTitle(dateString: string): { key: string; title: string } {
  const datePart = dateString.slice(0, 10);
  const parts = datePart.split('-').map(Number);
  if (parts.length === 3 && parts.every((part) => Number.isFinite(part))) {
    const { year, month } = getSalaryMonthForDate(datePart);
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const title = new Date(year, month - 1, 1).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
    });
    return { key, title };
  }
  return { key: 'unknown', title: 'Other' };
}

function groupExpensesByMonth(list: Expense[]): ExpenseMonthSection[] {
  const sorted = [...list].sort((a, b) => {
    const dateDiff = b.date.slice(0, 10).localeCompare(a.date.slice(0, 10));
    return dateDiff !== 0 ? dateDiff : b.id - a.id;
  });

  const sectionsMap = new Map<string, ExpenseMonthSection>();
  for (const expense of sorted) {
    const { key, title } = getMonthKeyAndTitle(expense.date);
    let section = sectionsMap.get(key);
    if (!section) {
      section = { key, title, subtotal: 0, data: [] };
      sectionsMap.set(key, section);
    }
    section.data.push(expense);
    section.subtotal += Number(expense.amount || 0);
  }

  return Array.from(sectionsMap.values());
}

function filterExpensesLocally(expenses: Expense[], query: string): Expense[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return expenses;
  }

  return expenses.filter((expense) => {
    const description = expense.description?.toLowerCase() ?? '';
    const category = expense.category_name?.toLowerCase() ?? '';
    const creator = expense.created_by_name?.toLowerCase() ?? '';
    return (
      description.includes(normalized) ||
      category.includes(normalized) ||
      creator.includes(normalized)
    );
  });
}

export const ExpensesScreen: React.FC<ExpensesScreenProps> = ({
  household,
  onOpenExpense,
  onEditExpense,
  onExpenseDeleted,
  onAddExpense,
  refreshKey,
}) => {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [selectedYear, setSelectedYear] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().year)
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().month)
  );
  const [pickerType, setPickerType] = useState<'year' | 'month' | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(household));

  const dateRange = useMemo(
    () => getYearMonthDateRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );
  const hasYearMonthFilter = Boolean(selectedYear || selectedMonth);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkDeleteModalVisible, setBulkDeleteModalVisible] = useState<boolean>(false);
  const [bulkDeleting, setBulkDeleting] = useState<boolean>(false);

  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [search]);

  const refreshPendingCount = useCallback(async () => {
    try {
      const pending = await getPendingExpenses();
      if (isMountedRef.current) {
        setPendingCount(pending.length);
      }
    } catch {
      // Ignore storage read errors when checking pending queue.
    }
  }, []);

  const loadExpenses = useCallback(
    async (isRefresh = false) => {
      void refreshPendingCount();

      if (!household) {
        if (isMountedRef.current) {
          setExpenses([]);
          setIsOffline(false);
          setLoading(false);
          setRefreshing(false);
        }
        return;
      }

      const requestId = ++requestIdRef.current;

      if (isMountedRef.current) {
        setExpenses([]);
        setHasMore(false);
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
      }

      try {
        const result = await expensesApi.listPaginated({
          household_id: household.id,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
          search: debouncedSearch || undefined,
          limit: PAGE_SIZE,
          offset: 0,
        });

        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        setExpenses(result.expenses);
        setHasMore(result.pagination.hasMore);
        setTotalCount(result.pagination.total);
        setIsOffline(false);
        setSyncError(null);

        if (!debouncedSearch && !hasYearMonthFilter) {
          await cacheExpenses(household.id, result.expenses);
        }
      } catch {
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        const cached = await getCachedExpenses(household.id);
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        let filtered = filterExpensesLocally(cached, debouncedSearch);
        if (dateRange.startDate || dateRange.endDate) {
          filtered = filtered.filter((item) => {
            const d = item.date.slice(0, 10);
            if (dateRange.startDate && d < dateRange.startDate) return false;
            if (dateRange.endDate && d > dateRange.endDate) return false;
            return true;
          });
        }
        setExpenses(filtered);
        setHasMore(false);
        setTotalCount(filtered.length);
        setIsOffline(true);
      } finally {
        if (isMountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [household, debouncedSearch, dateRange.startDate, dateRange.endDate, hasYearMonthFilter, refreshPendingCount]
  );

  const handleLoadMore = useCallback(async () => {
    if (!household || loading || loadingMore || !hasMore || isOffline) {
      return;
    }

    const requestId = requestIdRef.current;
    setLoadingMore(true);
    try {
      const result = await expensesApi.listPaginated({
        household_id: household.id,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        search: debouncedSearch || undefined,
        limit: PAGE_SIZE,
        offset: expenses.length,
      });

      if (!isMountedRef.current || requestId !== requestIdRef.current) {
        return;
      }

      setExpenses((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const next = [...prev];
        for (const item of result.expenses) {
          if (!seen.has(item.id)) {
            next.push(item);
          }
        }
        return next;
      });
      setHasMore(result.pagination.hasMore);
      setTotalCount(result.pagination.total);
    } catch {
      // Keep already loaded expenses on pagination failure
    } finally {
      if (isMountedRef.current) {
        setLoadingMore(false);
      }
    }
  }, [household, loading, loadingMore, hasMore, isOffline, debouncedSearch, dateRange.startDate, dateRange.endDate, expenses.length]);

  const sections = useMemo(() => groupExpensesByMonth(expenses), [expenses]);

  useEffect(() => {
    void loadExpenses(false);
  }, [loadExpenses, refreshKey]);

  const handleRefresh = useCallback(() => {
    void loadExpenses(true);
  }, [loadExpenses]);

  const handleSyncNow = useCallback(async () => {
    if (syncing) {
      return;
    }

    setSyncing(true);
    setSyncError(null);

    try {
      const result = await syncPendingExpenses();
      if (!isMountedRef.current) {
        return;
      }

      setPendingCount(result.remainingCount);

      if (result.remainingCount > 0) {
        setSyncError(
          `${result.remainingCount} ${
            result.remainingCount === 1 ? 'expense' : 'expenses'
          } could not be synced yet.`
        );
      }

      if (result.syncedCount > 0) {
        await loadExpenses(false);
      }
    } catch {
      if (isMountedRef.current) {
        setSyncError('Sync failed. Please check your connection and try again.');
      }
    } finally {
      if (isMountedRef.current) {
        setSyncing(false);
      }
    }
  }, [syncing, loadExpenses]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await expensesApi.remove(deleteTarget.id);
      setDeleteTarget(null);
      if (onExpenseDeleted) {
        onExpenseDeleted();
      } else {
        void loadExpenses(false);
      }
    } catch {
      showAlert('Delete Failed', 'Could not delete this expense. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
  }, []);

  const toggleSelectId = useCallback((id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    if (selectedIds.length === expenses.length && expenses.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(expenses.map((e) => e.id));
    }
  }, [expenses, selectedIds.length]);

  const selectedTotalAmount = useMemo(() => {
    const idSet = new Set(selectedIds);
    return expenses
      .filter((e) => idSet.has(e.id))
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  }, [expenses, selectedIds]);

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0 || bulkDeleting) return;
    setBulkDeleting(true);
    try {
      await expensesApi.bulkRemove(selectedIds);
      setBulkDeleteModalVisible(false);
      exitSelectionMode();
      if (onExpenseDeleted) {
        onExpenseDeleted();
      } else {
        void loadExpenses(false);
      }
    } catch {
      showAlert(
        'Delete Failed',
        'Could not delete the selected expenses. Please try again.'
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const renderExpenseItem = useCallback(
    ({ item }: { item: Expense }) => (
      <ExpenseCard
        expense={item}
        showContributors={household?.enable_contributors !== false}
        selectable={selectionMode}
        selected={selectionMode && selectedIds.includes(item.id)}
        onPress={() => {
          if (selectionMode) {
            toggleSelectId(item.id);
          } else {
            onOpenExpense(item.id);
          }
        }}
        onLongPress={() => {
          if (!selectionMode) {
            setSelectionMode(true);
            setSelectedIds([item.id]);
          } else {
            toggleSelectId(item.id);
          }
        }}
        onEdit={selectionMode ? undefined : onEditExpense}
        onDelete={selectionMode ? undefined : (exp) => setDeleteTarget(exp)}
      />
    ),
    [
      household?.enable_contributors,
      onOpenExpense,
      onEditExpense,
      selectionMode,
      selectedIds,
      toggleSelectId,
    ]
  );

  const renderEmptyState = () => {
    if (!household) {
      return (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Household Selected</Text>
          <Text style={styles.emptySubtitle}>
            Join or create a household to view and track expenses.
          </Text>
        </View>
      );
    }

    if (loading || refreshing) {
      return <ExpensesListSkeleton />;
    }

    if (debouncedSearch) {
      return (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No Matching Expenses</Text>
          <Text style={styles.emptySubtitle}>
            No expenses match &quot;{debouncedSearch}&quot;.
          </Text>
        </View>
      );
    }

    if (hasYearMonthFilter) {
      return (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No expense</Text>
        </View>
      );
    }

    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyTitle}>No Expenses Yet</Text>
        <Text style={styles.emptySubtitle}>
          Tap the + button to add your first household expense.
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Expenses</Text>
              {household ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {household.name}
                </Text>
              ) : null}
            </View>
            {expenses.length > 0 || selectionMode ? (
              <TouchableOpacity
                style={[
                  styles.selectToggleBtn,
                  selectionMode && styles.selectToggleBtnActive,
                ]}
                onPress={() => {
                  if (selectionMode) {
                    exitSelectionMode();
                  } else {
                    setSelectionMode(true);
                    setSelectedIds([]);
                  }
                }}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={selectionMode ? 'Cancel selection' : 'Select multiple expenses'}
              >
                <Text
                  style={[
                    styles.selectToggleText,
                    selectionMode && styles.selectToggleTextActive,
                  ]}
                >
                  {selectionMode ? 'Cancel' : 'Select'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search expenses..."
            placeholderTextColor="#64748b"
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search expenses"
          />
          {search.length > 0 ? (
            <TouchableOpacity
              style={styles.clearButton}
              onPress={() => setSearch('')}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
            >
              <Text style={styles.clearButtonText}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.filterWrap}>
          <YearMonthFilter
            year={selectedYear}
            month={selectedMonth}
            onChangeYear={setSelectedYear}
            onChangeMonth={setSelectedMonth}
          />
        </View>

        {isOffline ? (
          <View style={styles.offlineBanner} accessibilityRole="alert">
            <View style={styles.bannerTextContainer}>
              <Text style={styles.offlineTitle}>Offline Mode</Text>
              <Text style={styles.offlineSubtitle}>
                Showing cached expenses. Pull down to reconnect.
              </Text>
            </View>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => void loadExpenses(false)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Retry connection"
            >
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {pendingCount > 0 ? (
          <View style={styles.pendingBanner}>
            <View style={styles.bannerTextContainer}>
              <Text style={styles.pendingTitle}>
                {pendingCount} pending{' '}
                {pendingCount === 1 ? 'expense' : 'expenses'} to sync
              </Text>
              {syncError ? (
                <Text style={styles.pendingErrorText}>{syncError}</Text>
              ) : (
                <Text style={styles.pendingSubtitle}>
                  Saved offline and waiting to upload.
                </Text>
              )}
            </View>
            <TouchableOpacity
              style={[
                styles.syncButton,
                syncing ? styles.syncButtonDisabled : null,
              ]}
              onPress={() => void handleSyncNow()}
              disabled={syncing}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Sync Now"
            >
              {syncing ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text style={styles.syncButtonText}>Sync Now</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        <WebPullToRefresh refreshing={refreshing} onRefresh={handleRefresh}>
        <SectionList
          sections={loading || refreshing ? [] : sections}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderExpenseItem}
          renderSectionHeader={({ section }) => (
            <View style={styles.monthHeader}>
              <Text style={styles.monthTitle}>
                {section.title}{' '}
                <Text style={styles.monthCount}>
                  ({section.data.length})
                </Text>
              </Text>
              <Text style={styles.monthSubtotal}>
                {formatSignedInr(section.subtotal)}
              </Text>
            </View>
          )}
          stickySectionHeadersEnabled={false}
          onEndReached={() => void handleLoadMore()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            expenses.length > 0 && hasMore ? (
              <TouchableOpacity
                style={styles.loadMoreButton}
                onPress={() => void handleLoadMore()}
                disabled={loadingMore}
                activeOpacity={0.8}
              >
                {loadingMore ? (
                  <ActivityIndicator size="small" color="#818cf8" />
                ) : (
                  <Text style={styles.loadMoreText}>
                    Load More ({expenses.length} of {totalCount})
                  </Text>
                )}
              </TouchableOpacity>
            ) : expenses.length > 0 && totalCount > PAGE_SIZE ? (
              <Text style={styles.endOfListText}>
                Showing all {totalCount} expenses
              </Text>
            ) : undefined
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={renderEmptyState}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor="#818cf8"
              colors={['#4f46e5']}
            />
          }
        />
        </WebPullToRefresh>

        {selectionMode ? (
          <View style={styles.bulkActionBar}>
            <TouchableOpacity
              style={styles.bulkSelectAllBtn}
              onPress={handleToggleSelectAll}
              activeOpacity={0.8}
            >
              <Text style={styles.bulkSelectAllText}>
                {selectedIds.length === expenses.length && expenses.length > 0
                  ? 'Clear All'
                  : `Select All (${expenses.length})`}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.bulkDeleteBtn,
                selectedIds.length === 0 && styles.bulkDeleteBtnDisabled,
              ]}
              disabled={selectedIds.length === 0 || bulkDeleting}
              onPress={() => setBulkDeleteModalVisible(true)}
              activeOpacity={0.85}
            >
              <Text style={styles.bulkDeleteText}>
                Delete{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.fab}
            onPress={onAddExpense}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Add Expense"
          >
            <Text style={styles.fabText}>+</Text>
          </TouchableOpacity>
        )}

        <Modal
          visible={bulkDeleteModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!bulkDeleting) setBulkDeleteModalVisible(false);
          }}
        >
          <View style={styles.deleteBackdrop}>
            <View style={styles.deleteCard}>
              <Text style={styles.deleteTitle}>
                Delete {selectedIds.length}{' '}
                {selectedIds.length === 1 ? 'Expense' : 'Expenses'}?
              </Text>
              <Text style={styles.deleteBody}>
                Total: {formatSignedInr(selectedTotalAmount)}. This action cannot be
                undone.
              </Text>
              <View style={styles.deleteActions}>
                <TouchableOpacity
                  style={styles.deleteCancelBtn}
                  disabled={bulkDeleting}
                  onPress={() => setBulkDeleteModalVisible(false)}
                >
                  <Text style={styles.deleteCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.deleteConfirmBtn}
                  disabled={bulkDeleting}
                  onPress={() => void handleConfirmBulkDelete()}
                >
                  {bulkDeleting ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.deleteConfirmText}>Delete All</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <Modal
          visible={deleteTarget !== null}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <View style={styles.deleteBackdrop}>
            <View style={styles.deleteCard}>
              <Text style={styles.deleteTitle}>Delete Expense</Text>
              <Text style={styles.deleteBody}>
                Are you sure you want to delete &quot;{deleteTarget?.description}&quot; (
                {formatSignedInr(Number(deleteTarget?.amount ?? 0))})?
              </Text>
              <View style={styles.deleteActions}>
                <TouchableOpacity
                  style={styles.deleteCancelBtn}
                  disabled={deleting}
                  onPress={() => setDeleteTarget(null)}
                >
                  <Text style={styles.deleteCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.deleteConfirmBtn}
                  disabled={deleting}
                  onPress={() => void handleConfirmDelete()}
                >
                  {deleting ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.deleteConfirmText}>Delete</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  deleteBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  deleteCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 20,
  },
  deleteTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 8,
  },
  deleteBody: {
    fontSize: 14,
    lineHeight: 20,
    color: '#94a3b8',
    marginBottom: 20,
  },
  deleteActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  deleteCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#1e293b',
  },
  deleteCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#cbd5e1',
  },
  deleteConfirmBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#dc2626',
    minWidth: 78,
    alignItems: 'center',
  },
  deleteConfirmText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  selectToggleBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#111827',
  },
  selectToggleBtnActive: {
    backgroundColor: '#1e1b4b',
    borderColor: '#818cf8',
  },
  selectToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#cbd5e1',
  },
  selectToggleTextActive: {
    color: '#818cf8',
  },
  bulkActionBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#0f172a',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 6,
  },
  bulkSelectAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  bulkSelectAllText: {
    color: '#e2e8f0',
    fontSize: 13,
    fontWeight: '600',
  },
  bulkDeleteBtn: {
    backgroundColor: '#dc2626',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  bulkDeleteBtnDisabled: {
    opacity: 0.45,
  },
  bulkDeleteText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#f8fafc',
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: '#94a3b8',
    marginTop: 2,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    height: 44,
    fontSize: 15,
    color: '#f8fafc',
  },
  clearButton: {
    paddingLeft: 8,
    paddingVertical: 6,
  },
  clearButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#94a3b8',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#422006',
    borderWidth: 1,
    borderColor: '#854d0e',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  bannerTextContainer: {
    flex: 1,
  },
  offlineTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#fbbf24',
  },
  offlineSubtitle: {
    fontSize: 12,
    color: '#fbbf24',
    marginTop: 2,
  },
  retryButton: {
    backgroundColor: '#d97706',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  retryButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#1d4ed8',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  pendingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#93c5fd',
  },
  pendingSubtitle: {
    fontSize: 12,
    color: '#93c5fd',
    marginTop: 2,
  },
  pendingErrorText: {
    fontSize: 12,
    color: '#f87171',
    marginTop: 2,
  },
  syncButton: {
    backgroundColor: '#60a5fa',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minWidth: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncButtonDisabled: {
    opacity: 0.7,
  },
  syncButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  listContent: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 96,
  },
  loadingContainer: {
    flex: 1,
    paddingVertical: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#94a3b8',
    fontWeight: '500',
  },
  emptyCard: {
    backgroundColor: '#111827',
    borderRadius: 14,
    padding: 24,
    marginTop: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 19,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#60a5fa',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1e3a8a',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 6,
  },
  fabText: {
    fontSize: 30,
    fontWeight: '500',
    color: '#ffffff',
    lineHeight: 32,
  },
  monthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 4,
    marginTop: 6,
    marginBottom: 4,
  },
  monthTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
  },
  monthCount: {
    fontSize: 13,
    fontWeight: '500',
    color: '#94a3b8',
  },
  monthSubtotal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#94a3b8',
  },
  loadMoreButton: {
    marginTop: 8,
    marginBottom: 12,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#818cf8',
  },
  endOfListText: {
    textAlign: 'center',
    fontSize: 12,
    color: '#94a3b8',
    paddingVertical: 12,
  },
  filterWrap: {
    marginHorizontal: 16,
    marginBottom: 10,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  filterDropdown: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  filterDropdownText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#f8fafc',
  },
  filterDropdownPlaceholder: {
    color: '#94a3b8',
    fontWeight: '500',
  },
  filterChevron: {
    fontSize: 14,
    color: '#94a3b8',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
    maxHeight: '60%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#f8fafc',
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#818cf8',
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  modalOptionRowSelected: {
    backgroundColor: '#1e1b4b',
  },
  modalOptionText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#f8fafc',
  },
  modalCheckmark: {
    fontSize: 16,
    fontWeight: '700',
    color: '#818cf8',
  },
});
