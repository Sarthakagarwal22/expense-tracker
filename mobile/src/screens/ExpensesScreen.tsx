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
import {
  cacheExpenses,
  expensesApi,
  getCachedExpenses,
  getPendingExpenses,
  syncPendingExpenses,
} from '../services/api';
import { showAlert } from '../services/dialog';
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
    const [year, month] = parts;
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
  const [selectedYear, setSelectedYear] = useState<string>(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => String(new Date().getMonth() + 1));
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

  const renderExpenseItem = useCallback(
    ({ item }: { item: Expense }) => (
      <ExpenseCard
        expense={item}
        showContributors={household?.enable_contributors !== false}
        onPress={() => onOpenExpense(item.id)}
        onEdit={onEditExpense}
        onDelete={(exp) => setDeleteTarget(exp)}
      />
    ),
    [household?.enable_contributors, onOpenExpense, onEditExpense]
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
          <Text style={styles.title}>Expenses</Text>
          {household ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {household.name}
            </Text>
          ) : null}
        </View>

        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="Search expenses..."
            placeholderTextColor="#94a3b8"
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

        <View style={styles.filterRow}>
          <TouchableOpacity
            style={styles.filterDropdown}
            onPress={() => setPickerType('year')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.filterDropdownText,
                !selectedYear && styles.filterDropdownPlaceholder,
              ]}
            >
              {selectedYear || 'All Years'}
            </Text>
            <Text style={styles.filterChevron}>▾</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.filterDropdown}
            onPress={() => setPickerType('month')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.filterDropdownText,
                !selectedMonth && styles.filterDropdownPlaceholder,
              ]}
            >
              {MONTH_OPTIONS.find((m) => m.value === selectedMonth)?.label ||
                'All Months'}
            </Text>
            <Text style={styles.filterChevron}>▾</Text>
          </TouchableOpacity>
        </View>

        <Modal
          visible={pickerType !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setPickerType(null)}
        >
          <View style={styles.modalBackdrop}>
            <TouchableOpacity
              style={styles.modalDismissArea}
              activeOpacity={1}
              onPress={() => setPickerType(null)}
            />
            <View style={styles.modalSheet}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  {pickerType === 'year' ? 'Select Year' : 'Select Month'}
                </Text>
                <TouchableOpacity onPress={() => setPickerType(null)}>
                  <Text style={styles.modalCloseText}>Close</Text>
                </TouchableOpacity>
              </View>
              <FlatList
                data={
                  pickerType === 'year'
                    ? [
                        { value: '', label: 'All Years' },
                        ...YEAR_OPTIONS.map((yr) => ({ value: yr, label: yr })),
                      ]
                    : [{ value: '', label: 'All Months' }, ...MONTH_OPTIONS]
                }
                keyExtractor={(item) => item.value || 'all'}
                renderItem={({ item }) => {
                  const isSelected =
                    pickerType === 'year'
                      ? selectedYear === item.value
                      : selectedMonth === item.value;
                  return (
                    <TouchableOpacity
                      style={[
                        styles.modalOptionRow,
                        isSelected && styles.modalOptionRowSelected,
                      ]}
                      onPress={() => {
                        if (pickerType === 'year') {
                          setSelectedYear(item.value);
                        } else {
                          setSelectedMonth(item.value);
                          if (item.value && !selectedYear) {
                            setSelectedYear(String(CURRENT_YEAR));
                          }
                        }
                        setPickerType(null);
                      }}
                    >
                      <Text style={styles.modalOptionText}>{item.label}</Text>
                      {isSelected ? (
                        <Text style={styles.modalCheckmark}>✓</Text>
                      ) : null}
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          </View>
        </Modal>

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
                ₹{section.subtotal.toFixed(2)}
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
                  <ActivityIndicator size="small" color="#4f46e5" />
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
              tintColor="#4f46e5"
              colors={['#4f46e5']}
            />
          }
        />

        <TouchableOpacity
          style={styles.fab}
          onPress={onAddExpense}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Add Expense"
        >
          <Text style={styles.fabText}>+</Text>
        </TouchableOpacity>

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
                Are you sure you want to delete &quot;{deleteTarget?.description}&quot; (₹
                {Number(deleteTarget?.amount ?? 0).toFixed(2)})?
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
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 20,
  },
  deleteTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 8,
  },
  deleteBody: {
    fontSize: 14,
    lineHeight: 20,
    color: '#475569',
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
    backgroundColor: '#f1f5f9',
  },
  deleteCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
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
    backgroundColor: '#f8fafc',
  },
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#0f172a',
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748b',
    marginTop: 2,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    height: 44,
    fontSize: 15,
    color: '#0f172a',
  },
  clearButton: {
    paddingLeft: 8,
    paddingVertical: 6,
  },
  clearButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#64748b',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fffbeb',
    borderWidth: 1,
    borderColor: '#fde68a',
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
    color: '#92400e',
  },
  offlineSubtitle: {
    fontSize: 12,
    color: '#b45309',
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
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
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
    color: '#1e3a8a',
  },
  pendingSubtitle: {
    fontSize: 12,
    color: '#1d4ed8',
    marginTop: 2,
  },
  pendingErrorText: {
    fontSize: 12,
    color: '#dc2626',
    marginTop: 2,
  },
  syncButton: {
    backgroundColor: '#2563eb',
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
    color: '#64748b',
    fontWeight: '500',
  },
  emptyCard: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 24,
    marginTop: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 6,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748b',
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
    backgroundColor: '#2563eb',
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
    color: '#0f172a',
  },
  monthCount: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748b',
  },
  monthSubtotal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  loadMoreButton: {
    marginTop: 8,
    marginBottom: 12,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4f46e5',
  },
  endOfListText: {
    textAlign: 'center',
    fontSize: 12,
    color: '#64748b',
    paddingVertical: 12,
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
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  filterDropdownText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  filterDropdownPlaceholder: {
    color: '#64748b',
    fontWeight: '500',
  },
  filterChevron: {
    fontSize: 14,
    color: '#64748b',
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
    backgroundColor: '#ffffff',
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
    color: '#0f172a',
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4f46e5',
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
    backgroundColor: '#eef2ff',
  },
  modalOptionText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#0f172a',
  },
  modalCheckmark: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4f46e5',
  },
});
