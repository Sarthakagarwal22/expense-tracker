import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

interface SkeletonBlockProps {
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

/** Pulsing placeholder block that works identically on iOS, Android, and Web. */
export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  width = '100%',
  height = 14,
  borderRadius = 8,
  style,
}) => {
  const opacity = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 650,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [opacity]);

  return (
    <Animated.View
      style={[
        styles.block,
        { width, height, borderRadius, opacity },
        style,
      ]}
    />
  );
};

export const DashboardSkeleton: React.FC = () => (
  <View style={styles.stack}>
    {/* Hero card */}
    <View style={styles.card}>
      <SkeletonBlock width="38%" height={13} />
      <SkeletonBlock width="58%" height={34} borderRadius={10} style={styles.mt10} />
      <View style={styles.rowBetweenMt16}>
        <View style={styles.halfCol}>
          <SkeletonBlock width="48%" height={12} />
          <SkeletonBlock width="35%" height={20} style={styles.mt6} />
        </View>
        <View style={styles.halfCol}>
          <SkeletonBlock width="62%" height={12} />
          <SkeletonBlock width="55%" height={20} style={styles.mt6} />
        </View>
      </View>
    </View>

    {/* Top 5 Budgets at Risk card */}
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <SkeletonBlock width="52%" height={16} />
        <SkeletonBlock width="20%" height={13} />
      </View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={styles.mt14}>
          <View style={styles.rowBetween}>
            <SkeletonBlock width="40%" height={13} />
            <SkeletonBlock width="24%" height={13} />
          </View>
          <SkeletonBlock width="100%" height={8} borderRadius={99} style={styles.mt8} />
        </View>
      ))}
    </View>

    {/* Recent expenses card */}
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <SkeletonBlock width="42%" height={16} />
        <SkeletonBlock width="18%" height={13} />
      </View>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={styles.expenseRow}>
          <SkeletonBlock width={38} height={38} borderRadius={12} />
          <View style={styles.expenseRowMid}>
            <SkeletonBlock width="60%" height={14} />
            <SkeletonBlock width="40%" height={11} style={styles.mt6} />
          </View>
          <SkeletonBlock width={64} height={16} />
        </View>
      ))}
    </View>
  </View>
);

export const ExpensesListSkeleton: React.FC = () => (
  <View style={styles.stack}>
    <View style={styles.rowBetween}>
      <SkeletonBlock width="38%" height={15} />
      <SkeletonBlock width="22%" height={15} />
    </View>
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <View key={i} style={styles.cardCompact}>
        <View style={styles.expenseRowNoBorder}>
          <SkeletonBlock width={40} height={40} borderRadius={12} />
          <View style={styles.expenseRowMid}>
            <SkeletonBlock width={i % 2 === 0 ? '62%' : '48%'} height={15} />
            <SkeletonBlock width="44%" height={11} style={styles.mt6} />
          </View>
          <View style={styles.rightCol}>
            <SkeletonBlock width={68} height={16} />
            <SkeletonBlock width={42} height={11} style={styles.mt6} />
          </View>
        </View>
      </View>
    ))}
  </View>
);

export const StatsKpiSkeleton: React.FC = () => (
  <View style={styles.kpiRow}>
    {[0, 1, 2].map((i) => (
      <View key={i} style={styles.kpiCard}>
        <SkeletonBlock width="58%" height={11} />
        <SkeletonBlock width="78%" height={20} style={styles.mt8} />
      </View>
    ))}
  </View>
);

export const StatsCategorySkeleton: React.FC = () => (
  <View style={styles.stack}>
    <View style={styles.center}>
      <SkeletonBlock width={148} height={148} borderRadius={74} />
    </View>
    {[0, 1, 2, 3].map((i) => (
      <View key={i} style={styles.mt8}>
        <View style={styles.rowBetween}>
          <SkeletonBlock width="38%" height={13} />
          <SkeletonBlock width="26%" height={13} />
        </View>
        <SkeletonBlock width="100%" height={8} borderRadius={99} style={styles.mt6} />
      </View>
    ))}
  </View>
);

export const StatsTrendSkeleton: React.FC = () => (
  <View style={styles.barsWrap}>
    {[62, 95, 48, 84, 72].map((h, i) => (
      <View key={i} style={styles.barCol}>
        <SkeletonBlock width="68%" height={h} borderRadius={8} />
        <SkeletonBlock width="75%" height={10} style={styles.mt8} />
      </View>
    ))}
  </View>
);

export const StatsContributorsSkeleton: React.FC = () => (
  <View style={styles.stack}>
    {[0, 1].map((i) => (
      <View key={i}>
        <View style={styles.rowBetween}>
          <SkeletonBlock width="42%" height={13} />
          <SkeletonBlock width="24%" height={13} />
        </View>
        <SkeletonBlock width="100%" height={8} borderRadius={99} style={styles.mt6} />
      </View>
    ))}
  </View>
);

export const BudgetListSkeleton: React.FC = () => (
  <View style={styles.stack}>
    <View style={styles.kpiRow}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={styles.kpiCard}>
          <SkeletonBlock width="64%" height={11} />
          <SkeletonBlock width="72%" height={18} style={styles.mt8} />
        </View>
      ))}
    </View>
    {[0, 1, 2, 3, 4].map((i) => (
      <View key={i} style={styles.card}>
        <View style={styles.rowBetween}>
          <View style={styles.rowStart}>
            <SkeletonBlock width={38} height={38} borderRadius={12} />
            <View style={styles.ml12}>
              <SkeletonBlock width={110} height={15} />
              <SkeletonBlock width={76} height={11} style={styles.mt6} />
            </View>
          </View>
          <SkeletonBlock width={62} height={28} borderRadius={8} />
        </View>
        <SkeletonBlock width="100%" height={8} borderRadius={99} style={styles.mt14} />
        <View style={styles.rowBetweenMt8}>
          <SkeletonBlock width="38%" height={11} />
          <SkeletonBlock width="26%" height={11} />
        </View>
      </View>
    ))}
  </View>
);

export const ExpenseDetailSkeleton: React.FC = () => (
  <View style={styles.detailWrap}>
    <View style={styles.card}>
      <View style={styles.center}>
        <SkeletonBlock width={112} height={28} borderRadius={99} />
        <SkeletonBlock width={170} height={40} borderRadius={10} style={styles.mt16} />
        <SkeletonBlock width={120} height={18} style={styles.mt10} />
      </View>
      <View style={styles.divider} />
      <View style={styles.rowBetween}>
        <View style={styles.infoBox}>
          <SkeletonBlock width="42%" height={10} />
          <SkeletonBlock width="76%" height={15} style={styles.mt6} />
        </View>
        <View style={styles.infoBox}>
          <SkeletonBlock width="58%" height={10} />
          <SkeletonBlock width="82%" height={15} style={styles.mt6} />
        </View>
      </View>
    </View>
    <View style={styles.actionsRow}>
      <SkeletonBlock width="72%" height={48} borderRadius={12} />
      <SkeletonBlock width="24%" height={48} borderRadius={12} />
    </View>
  </View>
);

const styles = StyleSheet.create({
  block: {
    backgroundColor: '#e2e8f0',
  },
  stack: {
    gap: 12,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  cardCompact: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  rowBetweenMt8: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  rowBetweenMt16: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 18,
    gap: 12,
  },
  rowStart: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  halfCol: {
    flex: 1,
  },
  rightCol: {
    alignItems: 'flex-end',
  },
  expenseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  expenseRowNoBorder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  expenseRowMid: {
    flex: 1,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 10,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  center: {
    alignItems: 'center',
  },
  barsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 132,
    paddingHorizontal: 8,
    paddingTop: 12,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  detailWrap: {
    padding: 16,
    gap: 14,
  },
  divider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginVertical: 18,
  },
  infoBox: {
    width: '48%',
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 12,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  mt6: { marginTop: 6 },
  mt8: { marginTop: 8 },
  mt10: { marginTop: 10 },
  mt14: { marginTop: 14 },
  mt16: { marginTop: 16 },
  ml12: { marginLeft: 12 },
});
