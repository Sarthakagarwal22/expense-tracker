import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const PULL_THRESHOLD = 64;
const MAX_PULL = 92;

export interface WebPullToRefreshProps {
  refreshing: boolean;
  onRefresh: () => unknown;
  children: React.ReactNode;
}

function getScrollTop(node: HTMLElement | null): number {
  if (!node) return 0;
  // Walk descendants first because React Native Web's ScrollView is an inner overflow div
  const scroller = node.querySelector<HTMLElement>(
    '[style*="overflow-y: auto"], [style*="overflow-y:auto"], [data-testid*="scroll"]'
  );
  if (scroller && scroller.scrollTop > 0) {
    return scroller.scrollTop;
  }
  // Check the target itself and any scrolling parent
  let cur: HTMLElement | null = node;
  while (cur) {
    if (cur.scrollTop > 0) return cur.scrollTop;
    cur = cur.parentElement;
  }
  return typeof window !== 'undefined' ? window.scrollY || 0 : 0;
}

/**
 * Custom touch pull-to-refresh wrapper for Web / iOS & Android PWAs.
 * React Native Web's RefreshControl is a no-op and inner flex ScrollViews
 * block native browser pull-to-refresh, especially in standalone PWA mode.
 *
 * On native iOS/Android this renders `children` directly with zero overhead.
 */
export const WebPullToRefresh: React.FC<WebPullToRefreshProps> = ({
  refreshing,
  onRefresh,
  children,
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const startYRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const containerRef = useRef<HTMLElement | null>(null);

  const handleTouchStart = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (refreshing) return;
      const el = e.target as HTMLElement | null;
      // Ignore pulls starting inside a nested horizontal or scrolled element
      let cur = el;
      const root = containerRef.current as unknown as HTMLElement | null;
      while (cur && cur !== root) {
        if (cur.scrollTop > 0) {
          startYRef.current = null;
          activeRef.current = false;
          return;
        }
        cur = cur.parentElement;
      }
      if (getScrollTop(root) > 0) {
        startYRef.current = null;
        activeRef.current = false;
        return;
      }
      startYRef.current = e.touches[0]?.clientY ?? null;
      activeRef.current = true;
    },
    [refreshing]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLDivElement>) => {
      if (!activeRef.current || startYRef.current === null || refreshing) {
        return;
      }
      const currentY = e.touches[0]?.clientY ?? startYRef.current;
      const delta = currentY - startYRef.current;
      if (delta <= 0) {
        setPullDistance(0);
        return;
      }
      const damped = Math.min(MAX_PULL, delta * 0.55);
      setPullDistance(damped);
    },
    [refreshing]
  );

  const handleTouchEnd = useCallback(() => {
    if (!activeRef.current) return;
    const shouldRefresh = pullDistance >= PULL_THRESHOLD && !refreshing;
    activeRef.current = false;
    startYRef.current = null;
    setPullDistance(0);
    if (shouldRefresh) {
      void onRefresh();
    }
  }, [pullDistance, refreshing, onRefresh]);

  if (Platform.OS !== 'web') {
    return <>{children}</>;
  }

  const indicatorHeight = refreshing ? 44 : Math.max(0, pullDistance);
  const ready = pullDistance >= PULL_THRESHOLD;

  return (
    <View
      ref={containerRef as unknown as React.Ref<never>}
      style={styles.webContainer}
      // Web-only touch handlers for smooth pull-to-refresh inside standalone PWAs
      {...({
        onTouchStart: handleTouchStart,
        onTouchMove: handleTouchMove,
        onTouchEnd: handleTouchEnd,
        onTouchCancel: handleTouchEnd,
      } as Record<string, unknown>)}
    >
      {indicatorHeight > 0 ? (
        <View style={[styles.indicator, { height: indicatorHeight }]}>
          {refreshing ? (
            <View style={styles.indicatorRow}>
              <ActivityIndicator size="small" color="#818cf8" />
              <Text style={styles.indicatorText}>Refreshing...</Text>
            </View>
          ) : (
            <Text style={[styles.indicatorText, ready && styles.indicatorReady]}>
              {ready ? '↑ Release to refresh' : '↓ Pull to refresh'}
            </Text>
          )}
        </View>
      ) : null}
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  webContainer: {
    flex: 1,
  },
  indicator: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1120',
  },
  indicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  indicatorText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94a3b8',
  },
  indicatorReady: {
    color: '#818cf8',
  },
});
