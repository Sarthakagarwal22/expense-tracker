import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  CategoryPieChart,
  SpendingBarChart,
} from '../components/DashboardCharts';
import {
  YearMonthFilter,
  getYearMonthDateRange,
} from '../components/YearMonthFilter';
import {
  cacheStats,
  cacheSummary,
  dashboardApi,
  getCachedStats,
  getCachedSummary,
} from '../services/api';
import type {
  CategoryBreakdownItem,
  DashboardStats,
  DashboardSummary,
  Household,
  UserContributionItem,
} from '../types';

export interface StatsScreenProps {
  household: Household | null;
  refreshKey?: number;
}

const TREND_WINDOW_SIZE = 5;

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTrendWindowEndDate(
  period: 'monthly' | 'weekly',
  windowOffset: number
): string {
  const now = new Date();
  if (period === 'weekly') {
    const target = new Date(now);
    target.setDate(target.getDate() - windowOffset * 7);
    return formatIsoDate(target);
  }
  const target = new Date(now.getFullYear(), now.getMonth() - windowOffset, 1);
  const lastDay = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0
  ).getDate();
  target.setDate(lastDay);
  return formatIsoDate(target);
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

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return 'Failed to load stats. Pull down to retry.';
}

/**
 * Dedicated analytics screen with:
 * - Static top Year/Month filter controlling Category Breakdown & KPIs
 * - 5-bar Spending Trends graph with Prev/Next window navigation
 * - Local-first AsyncStorage caching with per-section inline loaders
 */
export const StatsScreen: React.FC<StatsScreenProps> = ({
  household,
  refreshKey = 0,
}) => {
  const [selectedYear, setSelectedYear] = useState<string>(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() => String(new Date().getMonth() + 1));
  const [period, setPeriod] = useState<'monthly' | 'weekly'>('monthly');
  const [trendOffset, setTrendOffset] = useState<number>(0);

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loadingStats, setLoadingStats] = useState<boolean>(false);
  const [loadingTrends, setLoadingTrends] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const statsReqIdRef = useRef(0);
  const trendsReqIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const dateRange = useMemo(
    () => getYearMonthDateRange(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const trendEndDate = useMemo(
    () => getTrendWindowEndDate(period, trendOffset),
    [period, trendOffset]
  );

  const statsCacheKey = household
    ? `${household.id}_${dateRange.startDate ?? 'all'}_${dateRange.endDate ?? 'all'}`
    : null;

  const summaryCacheKey = household
    ? `${household.id}_${period}_${TREND_WINDOW_SIZE}_${trendEndDate}`
    : null;

  const loadStatsSection = useCallback(async () => {
    if (!household || !statsCacheKey) {
      setStats(null);
      setLoadingStats(false);
      return;
    }

    const requestId = ++statsReqIdRef.current;

    // Show locally cached stats immediately while refreshing in background
    const cached = await getCachedStats(statsCacheKey);
    if (isMountedRef.current && requestId === statsReqIdRef.current && cached) {
      setStats(cached);
    }

    if (isMountedRef.current && requestId === statsReqIdRef.current) {
      setLoadingStats(true);
      setError(null);
    }

    try {
      const fresh = await dashboardApi.getStats(household.id, dateRange);
      if (!isMountedRef.current || requestId !== statsReqIdRef.current) {
        return;
      }
      setStats(fresh);
      void cacheStats(statsCacheKey, fresh);
    } catch (err) {
      if (!isMountedRef.current || requestId !== statsReqIdRef.current) {
        return;
      }
      if (!cached) {
        setError(getErrorMessage(err));
      }
    } finally {
      if (isMountedRef.current && requestId === statsReqIdRef.current) {
        setLoadingStats(false);
      }
    }
  }, [household?.id, statsCacheKey, dateRange]);

  const loadTrendsSection = useCallback(async () => {
    if (!household || !summaryCacheKey) {
      setSummary(null);
      setLoadingTrends(false);
      return;
    }

    const requestId = ++trendsReqIdRef.current;

    // Show locally cached trends immediately while refreshing in background
    const cached = await getCachedSummary(summaryCacheKey);
    if (isMountedRef.current && requestId === trendsReqIdRef.current && cached) {
      setSummary(cached);
    }

    if (isMountedRef.current && requestId === trendsReqIdRef.current) {
      setLoadingTrends(true);
    }

    try {
      const fresh = await dashboardApi.getSummary(household.id, {
        period,
        limit: TREND_WINDOW_SIZE,
        endDate: trendEndDate,
      });
      if (!isMountedRef.current || requestId !== trendsReqIdRef.current) {
        return;
      }
      setSummary(fresh);
      void cacheSummary(summaryCacheKey, fresh);
    } catch {
      // Keep locally cached trends on transient failure
    } finally {
      if (isMountedRef.current && requestId === trendsReqIdRef.current) {
        setLoadingTrends(false);
      }
    }
  }, [household?.id, summaryCacheKey, period, trendEndDate]);

  useEffect(() => {
    void loadStatsSection();
  }, [loadStatsSection]);

  useEffect(() => {
    void loadTrendsSection();
  }, [loadTrendsSection]);

  const didMountRefreshRef = useRef(false);
  useEffect(() => {
    if (!didMountRefreshRef.current) {
      didMountRefreshRef.current = true;
      return;
    }
    void Promise.all([loadStatsSection(), loadTrendsSection()]);
  }, [refreshKey, loadStatsSection, loadTrendsSection]);

  const handlePullToRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadStatsSection(), loadTrendsSection()]);
    } finally {
      if (isMountedRef.current) {
        setRefreshing(false);
      }
    }
  }, [loadStatsSection, loadTrendsSection]);

  const renderCategoryRow = (item: CategoryBreakdownItem, index: number) => {
    const barColor = item.color || '#4f46e5';
    const widthPercent = clampPercentage(item.percentage);
    const key =
      item.category_id !== null
        ? `cat-${item.category_id}`
        : `cat-uncat-${index}`;

    return (
      <View key={key} style={styles.rowItem}>
        <View style={styles.rowTop}>
          <View style={styles.rowLabelGroup}>
            <View style={[styles.dot, { backgroundColor: barColor }]} />
            <Text style={styles.rowLabel} numberOfLines={1}>
              {item.icon ? `${item.icon} ` : ''}
              {item.name}
            </Text>
          </View>
          <View style={styles.rowValueGroup}>
            <Text style={styles.rowAmount}>₹{Number(item.total).toFixed(2)}</Text>
            <Text style={styles.rowPercent}>{widthPercent.toFixed(1)}%</Text>
          </View>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${widthPercent}%`, backgroundColor: barColor },
            ]}
          />
        </View>
      </View>
    );
  };

  const renderContributorRow = (item: UserContributionItem) => {
    const widthPercent = clampPercentage(item.percentage);
    return (
      <View key={`contrib-${item.user_id}`} style={styles.rowItem}>
        <View style={styles.rowTop}>
          <View style={styles.rowLabelGroup}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>
                {getInitial(item.name, item.email)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.rowLabel} numberOfLines={1}>
                {item.name || item.email}
              </Text>
              <Text style={styles.rowMeta}>
                {item.expense_count}{' '}
                {item.expense_count === 1 ? 'expense' : 'expenses'}
              </Text>
            </View>
          </View>
          <View style={styles.rowValueGroup}>
            <Text style={styles.rowAmount}>
              ₹{Number(item.total_contributed).toFixed(2)}
            </Text>
            <Text style={styles.rowPercent}>{widthPercent.toFixed(1)}%</Text>
          </View>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${widthPercent}%`, backgroundColor: '#4f46e5' },
            ]}
          />
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      {/* Static top header + Year/Month filter for Category Breakdown */}
      <View style={styles.staticHeader}>
        <Text style={styles.pageTitle}>Stats</Text>
        <Text style={styles.pageSubtitle}>
          {household
            ? `${household.name} spending analytics`
            : 'Spending analytics'}
        </Text>
        <View style={styles.staticFilterWrap}>
          <YearMonthFilter
            year={selectedYear}
            month={selectedMonth}
            onChangeYear={setSelectedYear}
            onChangeMonth={setSelectedMonth}
          />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handlePullToRefresh()}
            tintColor="#4f46e5"
          />
        }
      >
        {error ? <Text style={styles.errorBanner}>{error}</Text> : null}

        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Total Spent</Text>
            <Text style={styles.kpiValue} numberOfLines={1}>
              {stats ? `₹${Number(stats.totalSpent).toFixed(2)}` : '—'}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Expenses</Text>
            <Text style={styles.kpiValue}>
              {stats ? stats.expenseCount : '—'}
            </Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Average</Text>
            <Text style={styles.kpiValue} numberOfLines={1}>
              {stats ? `₹${Number(stats.averageExpense).toFixed(2)}` : '—'}
            </Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, styles.noMargin]}>
              Category Breakdown
            </Text>
            {loadingStats ? (
              <ActivityIndicator size="small" color="#4f46e5" />
            ) : null}
          </View>
          {stats && stats.categoryBreakdown.length > 0 ? (
            <>
              <CategoryPieChart
                data={stats.categoryBreakdown}
                totalSpent={stats.totalSpent}
              />
              <View style={styles.list}>
                {stats.categoryBreakdown.map(renderCategoryRow)}
              </View>
            </>
          ) : loadingStats ? (
            <View style={styles.inlineLoader}>
              <ActivityIndicator size="small" color="#4f46e5" />
              <Text style={styles.emptyText}>Loading categories...</Text>
            </View>
          ) : (
            <Text style={styles.emptyText}>No expense</Text>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.chartHeader}>
            <View style={styles.titleWithSpinner}>
              <Text style={[styles.cardTitle, styles.noMargin]}>
                {period === 'monthly' ? '5-Month Trends' : '5-Week Trends'}
              </Text>
              {loadingTrends ? (
                <ActivityIndicator size="small" color="#4f46e5" />
              ) : null}
            </View>
            <View style={styles.periodToggle}>
              <TouchableOpacity
                style={[
                  styles.periodToggleBtn,
                  period === 'monthly' && styles.periodToggleBtnActive,
                ]}
                onPress={() => {
                  setPeriod('monthly');
                  setTrendOffset(0);
                }}
              >
                <Text
                  style={[
                    styles.periodToggleText,
                    period === 'monthly' && styles.periodToggleTextActive,
                  ]}
                >
                  Monthly
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.periodToggleBtn,
                  period === 'weekly' && styles.periodToggleBtnActive,
                ]}
                onPress={() => {
                  setPeriod('weekly');
                  setTrendOffset(0);
                }}
              >
                <Text
                  style={[
                    styles.periodToggleText,
                    period === 'weekly' && styles.periodToggleTextActive,
                  ]}
                >
                  Weekly
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.windowNav}>
            <TouchableOpacity
              style={styles.windowNavBtn}
              onPress={() => setTrendOffset((prev) => prev + 1)}
              activeOpacity={0.75}
            >
              <Text style={styles.windowNavText}>‹ Prev</Text>
            </TouchableOpacity>
            <Text style={styles.windowRangeLabel}>
              {summary && summary.trends.length > 0
                ? `${summary.trends[0].label.replace(/\b(\d{2})(\d{2})\b$/, '$2')} – ${summary.trends[summary.trends.length - 1].label.replace(/\b(\d{2})(\d{2})\b$/, '$2')}`
                : '—'}
            </Text>
            <TouchableOpacity
              style={[
                styles.windowNavBtn,
                trendOffset <= 0 && styles.windowNavBtnDisabled,
              ]}
              onPress={() => setTrendOffset((prev) => Math.max(0, prev - 1))}
              disabled={trendOffset <= 0}
              activeOpacity={0.75}
            >
              <Text
                style={[
                  styles.windowNavText,
                  trendOffset <= 0 && styles.windowNavTextDisabled,
                ]}
              >
                Next ›
              </Text>
            </TouchableOpacity>
          </View>

          {summary && summary.trends.length > 0 ? (
            <SpendingBarChart trends={summary.trends} />
          ) : loadingTrends ? (
            <View style={styles.inlineLoader}>
              <ActivityIndicator size="small" color="#4f46e5" />
              <Text style={styles.emptyText}>Loading trends...</Text>
            </View>
          ) : (
            <Text style={styles.emptyText}>No spending trends yet.</Text>
          )}
        </View>

        {household?.enable_contributors !== false ? (
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={[styles.cardTitle, styles.noMargin]}>
                Member Contributions
              </Text>
              {loadingStats ? (
                <ActivityIndicator size="small" color="#4f46e5" />
              ) : null}
            </View>
            {stats && stats.userContributions.length > 0 ? (
              <View style={styles.list}>
                {stats.userContributions.map(renderContributorRow)}
              </View>
            ) : loadingStats ? (
              <View style={styles.inlineLoader}>
                <ActivityIndicator size="small" color="#4f46e5" />
                <Text style={styles.emptyText}>Loading contributions...</Text>
              </View>
            ) : (
              <Text style={styles.emptyText}>No member contributions yet.</Text>
            )}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  staticHeader: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#f8fafc',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  staticFilterWrap: {
    marginTop: 10,
  },
  container: {
    padding: 16,
    paddingBottom: 32,
    gap: 14,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#0f172a',
  },
  pageSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
  },
  errorBanner: {
    backgroundColor: '#fef2f2',
    color: '#dc2626',
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    overflow: 'hidden',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 12,
  },
  noMargin: {
    marginBottom: 0,
  },
  titleWithSpinner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  periodToggle: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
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
    backgroundColor: '#ffffff',
    shadowColor: '#0f172a',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  periodToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  periodToggleTextActive: {
    color: '#4f46e5',
  },
  windowNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  windowNavBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  windowNavBtnDisabled: {
    opacity: 0.45,
  },
  windowNavText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
  },
  windowNavTextDisabled: {
    color: '#64748b',
  },
  windowRangeLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748b',
  },
  list: {
    gap: 12,
    marginTop: 10,
  },
  rowItem: {
    gap: 6,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rowLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  rowLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
    flexShrink: 1,
  },
  rowMeta: {
    fontSize: 12,
    color: '#64748b',
  },
  rowValueGroup: {
    alignItems: 'flex-end',
  },
  rowAmount: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  rowPercent: {
    fontSize: 11,
    color: '#64748b',
  },
  progressTrack: {
    height: 7,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#e0e7ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4338ca',
  },
  inlineLoader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  emptyText: {
    fontSize: 13,
    color: '#64748b',
    textAlign: 'center',
    paddingVertical: 14,
  },
});
