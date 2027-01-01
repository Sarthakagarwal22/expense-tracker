import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigator } from './navigation/AppNavigator';
import {
  authApi,
  cacheCategories,
  categoriesApi,
  clearStoredToken,
  getCachedCategories,
  getStoredToken,
  setStoredToken,
} from './services/api';
import { initializeNotifications } from './services/notifications';
import {
  clearActiveContext,
  saveActiveContext,
} from './services/headlessSmsTask';
import type { Category, Household, User } from './types';

function isUnauthorizedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const maybeResponse = (error as { response?: { status?: number } }).response;
  return maybeResponse?.status === 401;
}

/**
 * Root application component managing session restoration, multi-household state,
 * lazy-loaded members/categories, offline caching, and push notifications.
 */
export default function App(): React.JSX.Element {
  const [user, setUser] = useState<User | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<number | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const membersLoadedRef = useRef(false);
  const categoriesLoadedForRef = useRef<number | null>(null);

  const resetSessionState = useCallback(() => {
    membersLoadedRef.current = false;
    categoriesLoadedForRef.current = null;
    setUser(null);
    setHouseholds([]);
    setActiveHouseholdId(null);
    setCategories([]);
    setSessionError(null);
  }, []);

  const applyHouseholds = useCallback((list: Household[]) => {
    setHouseholds(list);
    setActiveHouseholdId((prev) => {
      if (prev !== null && list.some((h) => h.id === prev)) {
        return prev;
      }
      return list[0]?.id ?? null;
    });
  }, []);

  const loadCategoriesWithCache = useCallback(
    async (householdId?: number | null): Promise<boolean> => {
      try {
        const fetchedCategories = await categoriesApi.list(householdId);
        setCategories(fetchedCategories);
        try {
          await cacheCategories(fetchedCategories);
        } catch {
          // Ignore AsyncStorage write failures so UI still receives fetched data
        }
        return true;
      } catch (error) {
        if (isUnauthorizedError(error)) {
          throw error;
        }
        const cached = await getCachedCategories();
        if (cached.length > 0) {
          setCategories(cached);
        }
        return false;
      }
    },
    []
  );

  const loadSession = useCallback(async () => {
    setLoading(true);
    setSessionError(null);
    try {
      // On web, capture ?token=... after Google OAuth redirect before calling /auth/me
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const urlToken = params.get('token');
        if (urlToken) {
          await setStoredToken(urlToken);
          window.history.replaceState({}, '', '/');
        }
      }

      const token = await getStoredToken();
      if (!token) {
        resetSessionState();
        return;
      }

      // Single boot call for user/households, then preload categories so Add Expense is instant
      const meData = await authApi.getMe();
      const nextHouseholds = meData.households ?? [];
      const nextHouseholdId = nextHouseholds[0]?.id ?? null;
      membersLoadedRef.current = false;
      categoriesLoadedForRef.current = null;
      setUser(meData.user);
      applyHouseholds(nextHouseholds);

      if (nextHouseholdId !== null) {
        try {
          const ok = await loadCategoriesWithCache(nextHouseholdId);
          if (ok) {
            categoriesLoadedForRef.current = nextHouseholdId;
          }
        } catch (catError) {
          if (isUnauthorizedError(catError)) {
            throw catError;
          }
        }
      } else {
        setCategories([]);
      }
    } catch (error) {
      if (isUnauthorizedError(error)) {
        await clearStoredToken();
        resetSessionState();
      } else {
        setSessionError(
          'Temporarily unable to reach the server. Your session is still saved — please retry.'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [applyHouseholds, resetSessionState]);

  useEffect(() => {
    void initializeNotifications();
    void loadSession();
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      'serviceWorker' in navigator
    ) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Ignore service worker registration failures in local/unsupported contexts
      });
    }
  }, [loadSession]);

  const handleTokenReceived = useCallback(
    async (token: string) => {
      await setStoredToken(token);
      await loadSession();
    },
    [loadSession]
  );

  const handleLogout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore network/server logout errors and clear local session anyway
    }
    await clearStoredToken();
    await clearActiveContext();
    resetSessionState();
  }, [resetSessionState]);

  const refreshHouseholds = useCallback(async () => {
    try {
      const list = await authApi.getHouseholds();
      membersLoadedRef.current = true;
      applyHouseholds(list);
    } catch (error) {
      if (isUnauthorizedError(error)) {
        await clearStoredToken();
        resetSessionState();
      }
    }
  }, [applyHouseholds, resetSessionState]);

  const ensureMembersLoaded = useCallback(async () => {
    if (membersLoadedRef.current || households.length === 0) {
      return;
    }
    await refreshHouseholds();
  }, [households.length, refreshHouseholds]);

  const ensureCategoriesLoaded = useCallback(async () => {
    const targetId = activeHouseholdId;
    if (targetId !== null && categoriesLoadedForRef.current === targetId) {
      return;
    }
    try {
      const ok = await loadCategoriesWithCache(targetId);
      if (ok) {
        categoriesLoadedForRef.current = targetId;
      }
    } catch (error) {
      if (isUnauthorizedError(error)) {
        await clearStoredToken();
        resetSessionState();
      }
    }
  }, [activeHouseholdId, loadCategoriesWithCache, resetSessionState]);

  const handleSelectHousehold = useCallback(
    (id: number) => {
      setActiveHouseholdId(id);
      categoriesLoadedForRef.current = null;
      void loadCategoriesWithCache(id).then((ok) => {
        if (ok) {
          categoriesLoadedForRef.current = id;
        }
      });
    },
    [loadCategoriesWithCache]
  );

  const handleHouseholdReady = useCallback(
    async (selected: Household) => {
      membersLoadedRef.current = Boolean(
        selected.members && selected.members.length > 0
      );
      categoriesLoadedForRef.current = null;
      setHouseholds((prev) =>
        prev.some((h) => h.id === selected.id) ? prev : [...prev, selected]
      );
      setActiveHouseholdId(selected.id);
      const ok = await loadCategoriesWithCache(selected.id);
      if (ok) {
        categoriesLoadedForRef.current = selected.id;
      }
    },
    [loadCategoriesWithCache]
  );

  const handleRefreshCategories = useCallback(async () => {
    try {
      const ok = await loadCategoriesWithCache(activeHouseholdId);
      if (ok) {
        categoriesLoadedForRef.current = activeHouseholdId;
      }
    } catch (error) {
      if (isUnauthorizedError(error)) {
        await clearStoredToken();
        resetSessionState();
      }
    }
  }, [activeHouseholdId, loadCategoriesWithCache, resetSessionState]);

  const activeHousehold =
    households.find((h) => h.id === activeHouseholdId) ?? households[0] ?? null;

  useEffect(() => {
    if (user && activeHousehold) {
      void saveActiveContext({
        userId: user.id,
        householdId: activeHousehold.id,
        enableContributors: activeHousehold.enable_contributors !== false,
      });
    }
  }, [user, activeHousehold]);

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#818cf8" />
      </View>
    );
  }

  if (sessionError && !user) {
    return (
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" />
        <View style={styles.errorContainer}>
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Connection Issue</Text>
            <Text style={styles.errorMessage}>{sessionError}</Text>
            <View style={styles.errorActions}>
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={() => void loadSession()}
              >
                <Text style={styles.retryBtnText}>Retry</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.logoutBtn}
                onPress={() => void handleLogout()}
              >
                <Text style={styles.logoutBtnText}>Log out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <View
        style={
          Platform.OS === 'web' ? styles.webOuterShell : styles.nativeShell
        }
      >
        <View
          style={
            Platform.OS === 'web' ? styles.webPhoneFrame : styles.nativeShell
          }
        >
          <AppNavigator
            user={user}
            households={households}
            activeHouseholdId={activeHousehold?.id ?? null}
            household={activeHousehold}
            categories={categories}
            onTokenReceived={handleTokenReceived}
            onLogout={handleLogout}
            onHouseholdReady={handleHouseholdReady}
            onSelectHousehold={handleSelectHousehold}
            onRefreshHouseholds={refreshHouseholds}
            onRefreshCategories={handleRefreshCategories}
            onEnsureMembersLoaded={ensureMembersLoaded}
            onEnsureCategoriesLoaded={ensureCategoriesLoaded}
          />
        </View>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1120',
  },
  nativeShell: {
    flex: 1,
  },
  webOuterShell: {
    flex: 1,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  webPhoneFrame: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    backgroundColor: '#0b1120',
    overflow: 'hidden',
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: '#0b1120',
  },
  errorCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: '#1e293b',
    alignItems: 'center',
  },
  errorTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 8,
  },
  errorMessage: {
    fontSize: 14,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 10,
  },
  retryBtn: {
    backgroundColor: '#818cf8',
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryBtnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 14,
  },
  logoutBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  logoutBtnText: {
    color: '#f8fafc',
    fontWeight: '600',
    fontSize: 14,
  },
});
