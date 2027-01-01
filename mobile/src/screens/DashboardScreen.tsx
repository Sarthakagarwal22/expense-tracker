import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DashboardSkeleton } from '../components/Skeleton';
import { WebPullToRefresh } from '../components/WebPullToRefresh';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { ExpenseCard } from '../components/ExpenseCard';
import {
  YearMonthFilter,
  getCurrentSalaryYearMonth,
  getYearMonthDateRange,
} from '../components/YearMonthFilter';
import {
  cacheStats,
  cacheSummary,
  dashboardApi,
  expensesApi,
  getCachedStats,
  getCachedSummary,
} from '../services/api';
import { showAlert } from '../services/dialog';
import { formatSignedInr } from '../utils/formatCurrency';
import type {
  DashboardStats,
  DashboardSummary,
  Expense,
  Household,
  User,
} from '../types';

export interface DashboardScreenProps {
  user: User;
  household: Household | null;
  onOpenProfile: () => void;
  onOpenBudgets?: () => void;
  onOpenExpense: (expenseId: number) => void;
  onEditExpense?: (expense: Expense) => void;
  onExpenseDeleted?: () => void;
  onAddExpense: () => void;
  refreshKey?: number;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return 'Failed to load dashboard data. Pull down to retry.';
}

function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

function getInitial(name?: string | null, email?: string | null): string {
  const source = name?.trim() || email?.trim() || '?';
  return source.charAt(0).toUpperCase();
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  user,
  household,
  onOpenProfile,
  onOpenBudgets,
  onOpenExpense,
  onEditExpense,
  onExpenseDeleted,
  onAddExpense,
  refreshKey = 0,
}) => {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [selectedYear, setSelectedYear] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().year)
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    String(getCurrentSalaryYearMonth().month)
  );
  const [loading, setLoading] = useState<boolean>(Boolean(household));
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showTotalSpending, setShowTotalSpending] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await expensesApi.remove(deleteTarget.id);
      setDeleteTarget(null);
      if (onExpenseDeleted) {
        onExpenseDeleted();
      } else {
        void loadDashboard(false);
      }
    } catch (err) {
      showAlert('Delete Failed', getErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const dateRange = useMemo(
    () => getYearMonthDateRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const statsCacheKey = household
    ? `${household.id}_${dateRange.startDate ?? 'all'}_${dateRange.endDate ?? 'all'}`
    : null;
  const summaryCacheKey = household
    ? `${household.id}_home_${dateRange.startDate ?? 'all'}_${dateRange.endDate ?? 'all'}`
    : null;

  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadDashboard = useCallback(
    async (isRefresh = false) => {
      if (!household) {
        if (isMountedRef.current) {
          setStats(null);
          setSummary(null);
          setError(null);
          setLoading(false);
          setRefreshing(false);
        }
        return;
      }

      const requestId = ++requestIdRef.current;

      if (isMountedRef.current) {
        setError(null);
        setStats(null);
        setSummary(null);
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
      }

      try {
        const [statsData, summaryData] = await Promise.all([
          dashboardApi.getStats(household.id, dateRange),
          dashboardApi.getSummary(household.id, {
            period: 'monthly',
            limit: 5,
            startDate: dateRange.startDate,
            endDate: dateRange.endDate,
          }),
        ]);

        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        setStats(statsData);
        setSummary(summaryData);
        if (statsCacheKey) void cacheStats(statsCacheKey, statsData);
        if (summaryCacheKey) void cacheSummary(summaryCacheKey, summaryData);
      } catch (err) {
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        // Only fall back to cached data if the network request actually fails
        if (statsCacheKey && summaryCacheKey) {
          const [cachedStats, cachedSummary] = await Promise.all([
            getCachedStats(statsCacheKey),
            getCachedSummary(summaryCacheKey),
          ]);
          if (isMountedRef.current && requestId === requestIdRef.current) {
            if (cachedStats) setStats(cachedStats);
            if (cachedSummary) setSummary(cachedSummary);
          }
        }
        setError(getErrorMessage(err));
      } finally {
        if (isMountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [household?.id, dateRange, statsCacheKey, summaryCacheKey]
  );

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  const didMountRefreshRef = useRef(false);
  useEffect(() => {
    if (!didMountRefreshRef.current) {
      didMountRefreshRef.current = true;
      return;
    }
    void loadDashboard(true);
  }, [refreshKey, loadDashboard]);

  const handleRefresh = useCallback(() => {
    void loadDashboard(true);
  }, [loadDashboard]);

  const recentExpenses = summary?.recentExpenses ?? [];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      {/* Static top header + Year/Month filter */}
      <View style={styles.staticTopBar}>
        <View style={styles.staticHeaderRow}>
          <TouchableOpacity
            style={styles.headerTextContainer}
            onPress={onOpenProfile}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Open profile"
          >
            <Text style={styles.greeting} numberOfLines={1}>
              Hi, {user.name}
            </Text>
            <Text style={styles.householdName} numberOfLines={1}>
              {household ? household.name : 'No household selected'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.logoutButton}
            onPress={onOpenProfile}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Profile"
          >
            <Text style={styles.logoutButtonText}>Profile</Text>
          </TouchableOpacity>
        </View>

        {household ? (
          <View style={styles.staticFilterWrap}>
            <YearMonthFilter
              year={selectedYear}
              month={selectedMonth}
              onChangeYear={setSelectedYear}
              onChangeMonth={setSelectedMonth}
            />
          </View>
        ) : null}
      </View>

      <WebPullToRefresh refreshing={refreshing} onRefresh={handleRefresh}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor="#818cf8"
            colors={['#2563eb']}
          />
        }
      >

        {error ? (
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => void loadDashboard(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!household ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>No Household Found</Text>
            <Text style={styles.emptySubtitle}>
              Join or create a household to start tracking shared expenses.
            </Text>
          </View>
        ) : loading || refreshing ? (
          <DashboardSkeleton />
        ) : (
          <>
            <View style={styles.heroCard}>
              <Text style={styles.heroLabel}>Total Spending</Text>
              <View style={styles.heroAmountRow}>
                <Text style={styles.heroAmount}>
                  {showTotalSpending
                    ? formatSignedInr(stats ? stats.totalSpent : 0)
                    : '₹••••••'}
                </Text>
                <TouchableOpacity
                  style={styles.eyeButton}
                  onPress={() => setShowTotalSpending((prev) => !prev)}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showTotalSpending
                      ? 'Hide total spending'
                      : 'Show total spending'
                  }
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Svg
                    width={22}
                    height={22}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <Path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <Circle cx={12} cy={12} r={3} />
                    {!showTotalSpending ? (
                      <Line x1={3} y1={3} x2={21} y2={21} />
                    ) : null}
                  </Svg>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.budgetRiskCard}>
              <View style={styles.recentHeader}>
                <Text style={styles.sectionTitle}>Top 3 Budgets at Risk</Text>
                {onOpenBudgets ? (
                  <TouchableOpacity onPress={onOpenBudgets} activeOpacity={0.75}>
                    <Text style={styles.manageBudgetsLink}>Manage →</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {(stats?.budgetAlerts?.length ?? 0) === 0 ? (
                <Text style={styles.budgetEmptyText}>
                  No category budgets set yet. Open the Budget tab to set monthly limits.
                </Text>
              ) : (
                (stats?.budgetAlerts ?? []).slice(0, 3).map((item) => {
                  const pct = Number(item.percentage || 0);
                  const barColor =
                    pct >= 100 ? '#dc2626' : pct >= 80 ? '#d97706' : '#16a34a';
                  return (
                    <View key={item.category_id} style={styles.budgetRow}>
                      <View style={styles.budgetRowHeader}>
                        <Text style={styles.budgetCatName} numberOfLines={1}>
                          {item.icon ? `${item.icon}  ` : ''}
                          {item.name}
                        </Text>
                        <Text style={styles.budgetAmountText}>
                          ₹{item.spent.toFixed(0)} / ₹{item.budget.toFixed(0)}{' '}
                          <Text style={{ color: barColor, fontWeight: '700' }}>
                            ({pct.toFixed(0)}%)
                          </Text>
                        </Text>
                      </View>
                      <View style={styles.budgetTrack}>
                        <View
                          style={[
                            styles.budgetFill,
                            {
                              width: `${Math.min(100, pct)}%`,
                              backgroundColor: barColor,
                            },
                          ]}
                        />
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            <View style={styles.recentSection}>
              <View style={styles.recentHeader}>
                <Text style={styles.sectionTitle}>Recent Expenses</Text>
                {summary ? (
                  <Text style={styles.periodBadge}>Monthly</Text>
                ) : null}
              </View>
              {recentExpenses.length > 0 ? (
                recentExpenses.map((item) => (
                  <ExpenseCard
                    key={item.id}
                    expense={item}
                    showContributors={household?.enable_contributors !== false}
                    onPress={() => onOpenExpense(item.id)}
                    onEdit={onEditExpense}
                    onDelete={(exp) => setDeleteTarget(exp)}
                  />
                ))
              ) : (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyTitle}>No Recent Expenses</Text>
                  <Text style={styles.emptySubtitle}>
                    Tap &quot;Add Expense&quot; to log your first household
                    expense.
                  </Text>
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>
      </WebPullToRefresh>

      {household ? (
        <TouchableOpacity
          style={styles.fab}
          onPress={onAddExpense}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Add Expense"
        >
          <Text style={styles.fabPlus}>+</Text>
          <Text style={styles.fabLabel}>Add Expense</Text>
        </TouchableOpacity>
      ) : null}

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
  scrollView: {
    flex: 1,
  },
  staticTopBar: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#0b1120',
    borderBottomWidth: 1,
    borderBottomColor: '#1f2937',
  },
  staticHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  staticFilterWrap: {
    marginTop: 10,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 96,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  headerTextContainer: {
    flex: 1,
    marginRight: 12,
  },
  greeting: {
    fontSize: 24,
    fontWeight: '700',
    color: '#f8fafc',
  },
  householdName: {
    fontSize: 14,
    fontWeight: '500',
    color: '#94a3b8',
    marginTop: 2,
  },
  logoutButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  logoutButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#f87171',
  },
  errorCard: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    color: '#f87171',
    fontWeight: '500',
  },
  retryButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#dc2626',
  },
  retryButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#ffffff',
  },
  loadingContainer: {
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
  heroCard: {
    backgroundColor: '#1e3a8a',
    borderRadius: 18,
    padding: 20,
    marginBottom: 16,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 4,
  },
  heroLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#bfdbfe',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  heroAmountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: '800',
    color: '#ffffff',
  },
  eyeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  heroStatItem: {
    flex: 1,
  },
  heroStatDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    marginHorizontal: 14,
  },
  heroStatLabel: {
    fontSize: 12,
    color: '#dbeafe',
    marginBottom: 2,
  },
  heroStatValue: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  sectionCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 12,
  },
  sectionList: {
    gap: 12,
  },
  emptySectionText: {
    fontSize: 13,
    color: '#94a3b8',
  },
  breakdownItem: {
    gap: 6,
  },
  breakdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  breakdownLabelRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
  },
  categoryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  breakdownName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#e2e8f0',
    flexShrink: 1,
  },
  breakdownCount: {
    fontSize: 12,
    color: '#94a3b8',
    marginLeft: 6,
  },
  breakdownValues: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  breakdownAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
  },
  breakdownPercent: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94a3b8',
    minWidth: 42,
    textAlign: 'right',
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#1e293b',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  contributorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  contributorAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1e3a8a',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  contributorAvatarText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#93c5fd',
  },
  contributorInfo: {
    flex: 1,
  },
  contributorTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  contributorName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
    marginRight: 8,
  },
  contributorAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: '#f8fafc',
  },
  contributorSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  contributorMeta: {
    fontSize: 12,
    color: '#94a3b8',
  },
  contributorPercent: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94a3b8',
  },
  contributorBarTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#1e293b',
    overflow: 'hidden',
  },
  contributorBarFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#60a5fa',
  },
  recentSection: {
    marginTop: 4,
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  periodBadge: {
    fontSize: 12,
    fontWeight: '600',
    color: '#60a5fa',
    backgroundColor: '#172554',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 10,
  },
  emptyCard: {
    backgroundColor: '#111827',
    borderRadius: 14,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 18,
  },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#60a5fa',
    borderRadius: 28,
    paddingVertical: 13,
    paddingHorizontal: 18,
    shadowColor: '#1e3a8a',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 10,
    elevation: 6,
  },
  fabPlus: {
    fontSize: 20,
    fontWeight: '700',
    color: '#ffffff',
    marginRight: 6,
    lineHeight: 22,
  },
  fabLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ffffff',
  },
  budgetRiskCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 16,
    marginBottom: 18,
    gap: 12,
  },
  manageBudgetsLink: {
    fontSize: 13,
    fontWeight: '700',
    color: '#818cf8',
  },
  budgetEmptyText: {
    fontSize: 13,
    color: '#94a3b8',
    lineHeight: 19,
  },
  budgetRow: {
    gap: 6,
  },
  budgetRowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  budgetCatName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#f8fafc',
  },
  budgetAmountText: {
    fontSize: 12,
    color: '#94a3b8',
    fontWeight: '500',
  },
  budgetTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#1e293b',
    overflow: 'hidden',
  },
  budgetFill: {
    height: '100%',
    borderRadius: 999,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  chartHeaderTitle: {
    marginBottom: 0,
  },
  periodToggle: {
    flexDirection: 'row',
    backgroundColor: '#1e293b',
    borderRadius: 8,
    padding: 3,
    gap: 2,
  },
  periodToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  periodToggleBtnActive: {
    backgroundColor: '#111827',
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  periodToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94a3b8',
  },
  periodToggleTextActive: {
    color: '#818cf8',
  },
});
