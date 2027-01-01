import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type {
  Category,
  DashboardStats,
  DashboardSummary,
  Expense,
  ExpensePayload,
  Household,
  HouseholdMember,
  JoinRequest,
  PaginationMeta,
  PendingExpenseAction,
  User,
} from '../types';

const DEFAULT_API_BASE_URL =
  Platform.OS === 'android'
    ? 'http://10.0.2.2:8080/api'
    : 'http://localhost:8080/api';

export let API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_BASE_URL
)
  .trim()
  .replace(/\/+$/, '');

export const TOKEN_KEY = 'expense_tracker_token';
const EXPENSES_CACHE_PREFIX = 'expense_tracker_expenses_cache_';
const CATEGORIES_CACHE_KEY = 'expense_tracker_categories_cache';
const PENDING_EXPENSES_KEY = 'expense_tracker_pending_expenses';
const STATS_CACHE_PREFIX = 'expense_tracker_stats_cache_';
const SUMMARY_CACHE_PREFIX = 'expense_tracker_summary_cache_';

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  withCredentials: true,
});

/** Updates the API base URL at runtime (e.g., for a LAN IP or production server). */
export function setApiBaseUrl(url: string): void {
  const normalized = url.trim().replace(/\/+$/, '');
  API_BASE_URL = normalized;
  api.defaults.baseURL = normalized;
}

/** Retrieves the stored JWT token from AsyncStorage. */
export async function getStoredToken(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Persists the JWT token in AsyncStorage. */
export async function setStoredToken(token: string): Promise<void> {
  await AsyncStorage.setItem(TOKEN_KEY, token);
}

/** Removes the stored JWT token from AsyncStorage. */
export async function clearStoredToken(): Promise<void> {
  await AsyncStorage.removeItem(TOKEN_KEY);
}

/** Returns the Google OAuth login endpoint URL for mobile or web clients. */
export function getGoogleLoginUrl(options?: {
  platform?: 'mobile' | 'web';
  redirectUri?: string;
  nonce?: string;
  returnTo?: string;
}): string {
  const platform = options?.platform ?? 'mobile';
  const params = new URLSearchParams({ platform });
  if (platform === 'mobile') {
    if (options?.nonce) {
      params.set('nonce', options.nonce);
    } else if (options?.redirectUri) {
      params.set('redirect_uri', options.redirectUri);
    }
  } else if (options?.returnTo) {
    params.set('return_to', options.returnTo);
  }
  return `${API_BASE_URL}/auth/google?${params.toString()}`;
}

/** Checks if a mobile OAuth sign-in session has completed (one-time token exchange). */
export async function pollMobileAuthSession(
  nonce: string
): Promise<{ status: 'pending' } | { status: 'ready'; token: string }> {
  const { data } = await api.get<
    { status: 'pending' } | { status: 'ready'; token: string }
  >(`/auth/mobile-session/${encodeURIComponent(nonce)}`);
  return data;
}

api.interceptors.request.use(async (config) => {
  const token = await getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

async function readJsonArray<T>(key: string): Promise<T[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** Caches expenses for a specific household in AsyncStorage. */
export async function cacheExpenses(
  householdId: number,
  expenses: Expense[]
): Promise<void> {
  await AsyncStorage.setItem(
    `${EXPENSES_CACHE_PREFIX}${householdId}`,
    JSON.stringify(expenses)
  );
}

/** Retrieves cached expenses for a specific household from AsyncStorage. */
export async function getCachedExpenses(householdId: number): Promise<Expense[]> {
  return readJsonArray<Expense>(`${EXPENSES_CACHE_PREFIX}${householdId}`);
}

/** Caches categories in AsyncStorage. */
export async function cacheCategories(categories: Category[]): Promise<void> {
  await AsyncStorage.setItem(CATEGORIES_CACHE_KEY, JSON.stringify(categories));
}

/** Retrieves cached categories from AsyncStorage. */
export async function getCachedCategories(): Promise<Category[]> {
  return readJsonArray<Category>(CATEGORIES_CACHE_KEY);
}

/** Retrieves queued offline expense payloads awaiting synchronization. */
export async function getPendingExpenses(): Promise<PendingExpenseAction[]> {
  return readJsonArray<PendingExpenseAction>(PENDING_EXPENSES_KEY);
}

/** Queues an expense creation payload locally for later offline sync. */
export async function queueOfflineExpense(
  payload: ExpensePayload
): Promise<PendingExpenseAction> {
  const pending = await getPendingExpenses();
  const action: PendingExpenseAction = {
    localId: `offline_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    payload,
    createdAt: new Date().toISOString(),
  };
  pending.push(action);
  await AsyncStorage.setItem(PENDING_EXPENSES_KEY, JSON.stringify(pending));
  return action;
}

/**
 * Posts queued offline expenses sequentially to the backend, retaining any items
 * that still fail so they can be retried later.
 */
export async function syncPendingExpenses(): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  const pending = await getPendingExpenses();
  if (pending.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  const remaining: PendingExpenseAction[] = [];

  for (const item of pending) {
    try {
      await expensesApi.create(item.payload);
      syncedCount += 1;
    } catch {
      remaining.push(item);
    }
  }

  if (remaining.length === 0) {
    await AsyncStorage.removeItem(PENDING_EXPENSES_KEY);
  } else {
    await AsyncStorage.setItem(PENDING_EXPENSES_KEY, JSON.stringify(remaining));
  }

  return {
    syncedCount,
    remainingCount: remaining.length,
  };
}

/** Caches dashboard stats JSON locally for instant render on open. */
export async function cacheStats(
  cacheKey: string,
  stats: DashboardStats
): Promise<void> {
  await AsyncStorage.setItem(
    `${STATS_CACHE_PREFIX}${cacheKey}`,
    JSON.stringify(stats)
  );
}

/** Retrieves cached dashboard stats if present locally. */
export async function getCachedStats(
  cacheKey: string
): Promise<DashboardStats | null> {
  try {
    const raw = await AsyncStorage.getItem(`${STATS_CACHE_PREFIX}${cacheKey}`);
    return raw ? (JSON.parse(raw) as DashboardStats) : null;
  } catch {
    return null;
  }
}

/** Caches dashboard summary/trends JSON locally for instant render on open. */
export async function cacheSummary(
  cacheKey: string,
  summary: DashboardSummary
): Promise<void> {
  await AsyncStorage.setItem(
    `${SUMMARY_CACHE_PREFIX}${cacheKey}`,
    JSON.stringify(summary)
  );
}

/** Retrieves cached dashboard summary/trends if present locally. */
export async function getCachedSummary(
  cacheKey: string
): Promise<DashboardSummary | null> {
  try {
    const raw = await AsyncStorage.getItem(`${SUMMARY_CACHE_PREFIX}${cacheKey}`);
    return raw ? (JSON.parse(raw) as DashboardSummary) : null;
  } catch {
    return null;
  }
}

export const authApi = {
  async getMe(): Promise<{ user: User; households: Household[] }> {
    const { data } = await api.get<{ user: User; households: Household[] }>(
      '/auth/me'
    );
    return data;
  },

  async logout(): Promise<void> {
    await api.post('/auth/logout');
  },

  async getHouseholds(): Promise<Household[]> {
    const { data } = await api.get<{ households: Household[] } | Household[]>(
      '/auth/households'
    );
    return Array.isArray(data) ? data : data.households;
  },

  async createHousehold(name: string): Promise<Household> {
    const { data } = await api.post<{ household: Household }>(
      '/auth/households',
      { name }
    );
    return data.household;
  },

  async joinHousehold(
    inviteCode: string
  ): Promise<{ status: 'pending'; alreadyPending: boolean; request: JoinRequest }> {
    const { data } = await api.post<{
      status: 'pending';
      alreadyPending: boolean;
      request: JoinRequest;
    }>('/auth/households/join', { invite_code: inviteCode });
    return data;
  },

  async getMyJoinRequests(): Promise<JoinRequest[]> {
    const { data } = await api.get<{ requests: JoinRequest[] }>(
      '/auth/households/join-requests'
    );
    return data.requests ?? [];
  },

  async cancelJoinRequest(requestId: number): Promise<void> {
    await api.delete(`/auth/households/join-requests/${requestId}`);
  },

  async approveJoinRequest(householdId: number, requestId: number): Promise<void> {
    await api.post(`/auth/households/${householdId}/requests/${requestId}/approve`);
  },

  async rejectJoinRequest(householdId: number, requestId: number): Promise<void> {
    await api.post(`/auth/households/${householdId}/requests/${requestId}/reject`);
  },

  async inviteMember(
    householdId: number,
    email: string,
    role: 'admin' | 'member' = 'member'
  ): Promise<{ membership: unknown; member: HouseholdMember }> {
    const { data } = await api.post<{
      membership: unknown;
      member: HouseholdMember;
    }>(`/auth/households/${householdId}/invite`, { email, role });
    return data;
  },

  async removeMember(householdId: number, userId: number): Promise<void> {
    await api.delete(`/auth/households/${householdId}/members/${userId}`);
  },

  async updateHouseholdSettings(
    householdId: number,
    settings: { enable_contributors: boolean }
  ): Promise<Household> {
    const { data } = await api.patch<{ household: Household }>(
      `/auth/households/${householdId}/settings`,
      settings
    );
    return data.household;
  },
};

export const expensesApi = {
  async listPaginated(params?: {
    household_id?: number;
    startDate?: string;
    endDate?: string;
    category_id?: number;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ expenses: Expense[]; pagination: PaginationMeta }> {
    const { data } = await api.get<
      { expenses: Expense[]; pagination?: PaginationMeta } | Expense[]
    >('/expenses', { params });
    if (Array.isArray(data)) {
      return {
        expenses: data,
        pagination: {
          total: data.length,
          limit: params?.limit ?? data.length,
          offset: params?.offset ?? 0,
          hasMore: false,
        },
      };
    }
    const list = data.expenses ?? [];
    return {
      expenses: list,
      pagination: data.pagination ?? {
        total: list.length,
        limit: params?.limit ?? 20,
        offset: params?.offset ?? 0,
        hasMore: false,
      },
    };
  },

  async list(params?: {
    household_id?: number;
    startDate?: string;
    endDate?: string;
    category_id?: number;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<Expense[]> {
    const { expenses } = await expensesApi.listPaginated(params);
    return expenses;
  },

  async getById(id: number): Promise<Expense> {
    const { data } = await api.get<{ expense: Expense }>(`/expenses/${id}`);
    return data.expense;
  },

  async create(payload: ExpensePayload): Promise<Expense> {
    const { data } = await api.post<{ expense: Expense }>('/expenses', payload);
    return data.expense;
  },

  async createBatch(payload: {
    householdId: number;
    date: string;
    description?: string;
    expenses: ExpensePayload[];
  }): Promise<Expense[]> {
    const { data } = await api.post<{ expenses: Expense[] }>(
      '/expenses',
      payload
    );
    return data.expenses ?? [];
  },

  async update(id: number, payload: ExpensePayload): Promise<Expense> {
    const { data } = await api.put<{ expense: Expense }>(
      `/expenses/${id}`,
      payload
    );
    return data.expense;
  },

  async splitUpdate(
    id: number,
    payload: {
      householdId: number;
      date: string;
      description?: string;
      expenses: ExpensePayload[];
    }
  ): Promise<Expense[]> {
    const { data } = await api.put<{ expenses: Expense[] }>(
      `/expenses/${id}`,
      payload
    );
    return data.expenses ?? [];
  },

  async remove(id: number): Promise<void> {
    await api.delete(`/expenses/${id}`);
  },

  async bulkRemove(
    ids: number[]
  ): Promise<{ deletedIds: number[]; deletedCount: number }> {
    const { data } = await api.post<{
      ok: boolean;
      deletedIds: number[];
      deletedCount: number;
    }>('/expenses/bulk-delete', { ids });
    return {
      deletedIds: data.deletedIds ?? [],
      deletedCount: Number(data.deletedCount ?? 0),
    };
  },

  async addContributor(
    expenseId: number,
    user_id: number,
    amount: number
  ): Promise<Expense> {
    const { data } = await api.post<{ contributor: unknown; expense: Expense }>(
      `/expenses/${expenseId}/contributors`,
      { user_id, amount }
    );
    return data.expense;
  },

  async removeContributor(expenseId: number, userId: number): Promise<Expense> {
    const { data } = await api.delete<{ ok: boolean; expense: Expense }>(
      `/expenses/${expenseId}/contributors/${userId}`
    );
    return data.expense;
  },
};

export const categoriesApi = {
  async list(
    householdId?: number | null,
    range?: { startDate?: string; endDate?: string }
  ): Promise<Category[]> {
    const params: Record<string, string | number> = {};
    if (householdId) params.household_id = householdId;
    if (range?.startDate) params.startDate = range.startDate;
    if (range?.endDate) params.endDate = range.endDate;
    const { data } = await api.get<{ categories: Category[] } | Category[]>(
      '/categories',
      { params: Object.keys(params).length > 0 ? params : undefined }
    );
    return Array.isArray(data) ? data : data.categories;
  },

  async create(payload: {
    householdId?: number | null;
    name: string;
    color: string;
    icon: string;
    budget?: number | null;
  }): Promise<Category> {
    const { data } = await api.post<{ category: Category }>(
      '/categories',
      payload
    );
    return data.category;
  },

  async update(
    id: number,
    payload: {
      householdId?: number | null;
      name?: string;
      color?: string;
      icon?: string;
      budget?: number | null;
    }
  ): Promise<Category> {
    const { data } = await api.put<{ category: Category }>(
      `/categories/${id}`,
      payload
    );
    return data.category;
  },

  async setBudget(
    id: number,
    payload: { householdId?: number | null; amount: number | null }
  ): Promise<Category> {
    const { data } = await api.put<{ category: Category }>(
      `/categories/${id}/budget`,
      payload
    );
    return data.category;
  },

  async remove(
    id: number,
    reassignTo?: number | null
  ): Promise<{ ok: boolean; reassignedCount: number }> {
    const params =
      reassignTo !== undefined && reassignTo !== null ? { reassignTo } : undefined;
    const { data } = await api.delete<{ ok: boolean; reassignedCount?: number }>(
      `/categories/${id}`,
      { params }
    );
    return {
      ok: Boolean(data?.ok ?? true),
      reassignedCount: Number(data?.reassignedCount ?? 0),
    };
  },
};

export const dashboardApi = {
  async getHouseholds(): Promise<Household[]> {
    const { data } = await api.get<{ households: Household[] } | Household[]>(
      '/dashboard/households'
    );
    return Array.isArray(data) ? data : data.households;
  },

  async getStats(
    householdId: number,
    params?: { startDate?: string; endDate?: string }
  ): Promise<DashboardStats> {
    const { data } = await api.get<DashboardStats>(
      `/dashboard/households/${householdId}/stats`,
      { params }
    );
    return data;
  },

  async getSummary(
    householdId: number,
    params?: {
      period?: 'weekly' | 'monthly';
      limit?: number;
      startDate?: string;
      endDate?: string;
    }
  ): Promise<DashboardSummary> {
    const { data } = await api.get<DashboardSummary>(
      `/dashboard/households/${householdId}/summary`,
      { params }
    );
    return data;
  },
};

export interface AutomationTokenInfo {
  id: number;
  user_id: number;
  household_id: number;
  household_name?: string;
  token_prefix: string;
  label: string;
  last_used_at: string | null;
  created_at: string;
}

export const automationApi = {
  async listTokens(): Promise<AutomationTokenInfo[]> {
    const { data } = await api.get<{ tokens: AutomationTokenInfo[] }>(
      '/automation/tokens'
    );
    return data.tokens ?? [];
  },

  async createToken(payload: {
    householdId?: number;
    label?: string;
  }): Promise<{ token: string; tokenInfo: AutomationTokenInfo }> {
    const { data } = await api.post<{
      token: string;
      tokenInfo: AutomationTokenInfo;
    }>('/automation/tokens', payload);
    return data;
  },

  async revokeToken(id: number): Promise<void> {
    await api.delete(`/automation/tokens/${id}`);
  },
};
