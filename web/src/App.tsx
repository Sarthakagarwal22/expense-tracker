import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { AddFromSmsPage, PENDING_SMS_STORAGE_KEY } from './pages/AddFromSmsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { DashboardPage } from './pages/DashboardPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { HouseholdOnboardingPage } from './pages/HouseholdOnboardingPage';
import { HouseholdsPage } from './pages/HouseholdsPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import {
  authApi,
  categoriesApi,
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from './services/api';
import type { Category, Household, User } from './types';

const ACTIVE_HOUSEHOLD_KEY = 'active_household_id';

function getStoredHouseholdId(): number | null {
  const raw = localStorage.getItem(ACTIVE_HOUSEHOLD_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function persistActiveHouseholdId(id: number | null): void {
  if (id === null) {
    localStorage.removeItem(ACTIVE_HOUSEHOLD_KEY);
  } else {
    localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, String(id));
  }
}

function resolveActiveHouseholdId(list: Household[]): number | null {
  const storedId = getStoredHouseholdId();
  if (storedId !== null && list.some((h) => h.id === storedId)) {
    return storedId;
  }
  return list.length > 0 ? list[0].id : null;
}

/** Inner application shell managing auth session, household state, and routing. */
function AppContent() {
  const navigate = useNavigate();
  const location = useLocation();

  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<number | null>(() =>
    getStoredHouseholdId()
  );
  const [categories, setCategories] = useState<Category[]>([]);
  const [openAddSignal, setOpenAddSignal] = useState<number>(0);

  const applyHouseholds = useCallback((list: Household[]) => {
    setHouseholds(list);
    const nextActiveId = resolveActiveHouseholdId(list);
    setActiveHouseholdId(nextActiveId);
    persistActiveHouseholdId(nextActiveId);
  }, []);

  const sessionRequestRef = useRef(0);
  const didInitRef = useRef(false);
  const membersLoadedRef = useRef(false);
  const categoriesLoadedForRef = useRef<number | null>(null);

  const loadSession = useCallback(async (): Promise<boolean> => {
    const requestId = ++sessionRequestRef.current;
    setSessionError(null);
    try {
      // Single boot call: /auth/me returns user + basic households (no members/categories yet)
      const meData = await authApi.getMe();
      if (requestId !== sessionRequestRef.current) {
        return true;
      }
      const householdsData = meData.households ?? [];
      const nextHouseholdId = resolveActiveHouseholdId(householdsData);
      membersLoadedRef.current = false;
      categoriesLoadedForRef.current = null;
      setUser(meData.user);
      setHouseholds(householdsData);
      setActiveHouseholdId(nextHouseholdId);
      persistActiveHouseholdId(nextHouseholdId);
      setCategories([]);
      return true;
    } catch (err) {
      if (requestId !== sessionRequestRef.current) {
        return false;
      }
      if (axios.isAxiosError(err) && err.response?.status === 401) {
        clearStoredToken();
        setUser(null);
        setHouseholds([]);
        setCategories([]);
        setActiveHouseholdId(null);
        return false;
      }
      // Keep the stored token on transient network/DB errors instead of logging the user out
      if (getStoredToken()) {
        setSessionError(
          'Temporarily unable to reach the server. Your session is still saved — please retry.'
        );
      } else {
        setUser(null);
      }
      return false;
    } finally {
      if (requestId === sessionRequestRef.current) {
        setLoading(false);
      }
    }
  }, [applyHouseholds]);

  useEffect(() => {
    if (didInitRef.current) {
      return;
    }
    didInitRef.current = true;

    // If the user opened /add-from-sms#sender=...&text=... before authenticating,
    // stash the SMS strictly in browser sessionStorage and wipe the URL hash so
    // it survives the Google OAuth redirect and never touches any server.
    if (window.location.pathname.startsWith('/add-from-sms') && window.location.hash) {
      const hashParams = new URLSearchParams(window.location.hash.slice(1));
      const smsText = hashParams.get('text');
      const smsSender = hashParams.get('sender');
      if (smsText && smsText.trim()) {
        try {
          sessionStorage.setItem(
            PENDING_SMS_STORAGE_KEY,
            JSON.stringify({ sender: smsSender?.trim() || null, text: smsText })
          );
        } catch {
          // Ignore storage failures
        }
        window.history.replaceState({}, '', '/add-from-sms');
      }
    }

    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (urlToken) {
      setStoredToken(urlToken);
      let nextPath = '/';
      try {
        if (sessionStorage.getItem(PENDING_SMS_STORAGE_KEY)) {
          nextPath = '/add-from-sms';
        }
      } catch {
        // Ignore storage errors
      }
      window.history.replaceState({}, '', nextPath);
      if (nextPath !== '/') {
        navigate(nextPath, { replace: true });
      }
    }
    void loadSession();
  }, [loadSession]);

  const handleLogout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore logout request errors
    }
    clearStoredToken();
    membersLoadedRef.current = false;
    categoriesLoadedForRef.current = null;
    setUser(null);
    setHouseholds([]);
    setCategories([]);
    setActiveHouseholdId(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  const refreshCategories = useCallback(
    async (householdIdOverride?: number | null) => {
      const targetId = householdIdOverride ?? activeHouseholdId;
      try {
        const data = targetId ? await categoriesApi.list(targetId) : [];
        categoriesLoadedForRef.current = targetId ?? null;
        setCategories(data);
      } catch {
        // Ignore category refresh errors
      }
    },
    [activeHouseholdId]
  );

  const refreshHouseholds = useCallback(async () => {
    try {
      const data = await authApi.getHouseholds();
      membersLoadedRef.current = true;
      applyHouseholds(data);
    } catch {
      // Ignore household refresh errors
    }
  }, [applyHouseholds]);

  const handleSelectHousehold = useCallback(
    (id: number) => {
      setActiveHouseholdId(id);
      persistActiveHouseholdId(id);
      categoriesLoadedForRef.current = null;
      if (
        location.pathname.startsWith('/expenses') ||
        location.pathname.startsWith('/budgets') ||
        location.pathname.startsWith('/categories')
      ) {
        void refreshCategories(id);
      }
    },
    [location.pathname, refreshCategories]
  );

  // Lazy-load members and categories only when a route actually needs them
  useEffect(() => {
    if (!user || households.length === 0) {
      return;
    }

    const needsMembers =
      location.pathname.startsWith('/expenses') ||
      location.pathname.startsWith('/households');
    const needsCategories =
      location.pathname.startsWith('/expenses') ||
      location.pathname.startsWith('/budgets') ||
      location.pathname.startsWith('/categories') ||
      location.pathname.startsWith('/add-from-sms');

    if (needsMembers && !membersLoadedRef.current) {
      void refreshHouseholds();
    }

    if (
      needsCategories &&
      activeHouseholdId !== null &&
      categoriesLoadedForRef.current !== activeHouseholdId
    ) {
      void refreshCategories(activeHouseholdId);
    }
  }, [
    user,
    households.length,
    location.pathname,
    activeHouseholdId,
    refreshHouseholds,
    refreshCategories,
  ]);

  const handleHouseholdReady = useCallback(
    async (household: Household) => {
      setActiveHouseholdId(household.id);
      persistActiveHouseholdId(household.id);
      membersLoadedRef.current = false;
      categoriesLoadedForRef.current = null;
      await refreshHouseholds();
      navigate('/', { replace: true });
    },
    [refreshHouseholds, navigate]
  );

  const handleQuickAdd = useCallback(() => {
    setOpenAddSignal((prev) => prev + 1);
    navigate('/expenses');
  }, [navigate]);

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (sessionError && !user) {
    return (
      <div className="login-page">
        <div className="login-card" style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 8px', fontSize: 20 }}>Connection Issue</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--text-muted)', fontSize: 14 }}>
            {sessionError}
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setLoading(true);
                void loadSession();
              }}
            >
              Retry
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleLogout}>
              Log out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeHousehold =
    households.find((h) => h.id === activeHouseholdId) ?? households[0] ?? null;

  return (
    <Routes>
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to="/" replace />
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        path="/*"
        element={
          user ? (
            households.length === 0 ? (
              <HouseholdOnboardingPage
                user={user}
                onHouseholdReady={handleHouseholdReady}
                onLogout={handleLogout}
              />
            ) : (
              <div className="app-shell">
              <Navbar
                user={user}
                households={households}
                activeHouseholdId={activeHouseholdId}
                onSelectHousehold={handleSelectHousehold}
                onLogout={handleLogout}
              />
              <main className="main-content">
                <Routes>
                  <Route
                    path="/"
                    element={
                      <DashboardPage
                        household={activeHousehold}
                        onQuickAdd={handleQuickAdd}
                      />
                    }
                  />
                  <Route
                    path="/expenses"
                    element={
                      <ExpensesPage
                        household={activeHousehold}
                        categories={categories}
                        currentUserId={user.id}
                        openAddSignal={openAddSignal}
                        onDataChanged={refreshHouseholds}
                        onCategoryCreated={() => void refreshCategories(activeHousehold?.id)}
                      />
                    }
                  />
                  <Route
                    path="/budgets"
                    element={
                      <CategoriesPage
                        household={activeHousehold}
                        categories={categories}
                        onRefresh={() => refreshCategories(activeHousehold?.id)}
                      />
                    }
                  />
                  <Route
                    path="/categories"
                    element={<Navigate to="/budgets" replace />}
                  />
                  <Route
                    path="/households"
                    element={
                      <HouseholdsPage
                        households={households}
                        activeHouseholdId={activeHouseholdId}
                        currentUserId={user.id}
                        onSelectHousehold={handleSelectHousehold}
                        onRefresh={refreshHouseholds}
                      />
                    }
                  />
                  <Route
                    path="/add-from-sms"
                    element={
                      <AddFromSmsPage
                        user={user}
                        household={activeHousehold}
                        categories={categories}
                        onRefreshCategories={() => refreshCategories(activeHousehold?.id)}
                      />
                    }
                  />
                  <Route
                    path="/profile"
                    element={
                      <ProfilePage
                        user={user}
                        household={activeHousehold}
                        onLogout={handleLogout}
                      />
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </main>
            </div>
            )
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
    </Routes>
  );
}

/** Root application component wrapped in BrowserRouter. */
export default function App() {
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  );
}
