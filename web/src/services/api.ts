import axios from 'axios';
import type {
  Category,
  DashboardStats,
  DashboardSummary,
  Expense,
  ExpensePayload,
  Household,
  JoinRequest,
  PaginationMeta,
  User,
} from '../types';

const API_BASE_URL =
  (import.meta as ImportMeta & { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL || '/api';

export const TOKEN_KEY = 'expense_tracker_token';

/** Retrieves the stored JWT token from localStorage. */
export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

/** Persists the JWT token to localStorage. */
export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

/** Removes the stored JWT token from localStorage. */
export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

/** Returns the Google OAuth login endpoint URL for the web client. */
export function getGoogleLoginUrl(): string {
  return `${API_BASE_URL}/auth/google?platform=web`;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const authApi = {
  async getMe(): Promise<{ user: User; households: Household[] }> {
    const { data } = await api.get<{ user: User; households: Household[] }>('/auth/me');
    return data;
  },

  async logout(): Promise<void> {
    await api.post('/auth/logout');
  },

  async getHouseholds(): Promise<Household[]> {
    const { data } = await api.get<{ households: Household[] } | Household[]>('/auth/households');
    return Array.isArray(data) ? data : data.households;
  },

  async createHousehold(name: string): Promise<Household> {
    const { data } = await api.post<{ household: Household } | Household>('/auth/households', {
      name,
    });
    return 'household' in data ? data.household : data;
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
  ): Promise<void> {
    await api.post(`/auth/households/${householdId}/invite`, { email, role });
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
    const { data } = await api.get<{ expense: Expense } | Expense>(`/expenses/${id}`);
    return 'expense' in data ? data.expense : data;
  },

  async create(payload: ExpensePayload): Promise<Expense> {
    const { data } = await api.post<{ expense: Expense } | Expense>('/expenses', payload);
    return 'expense' in data ? data.expense : data;
  },

  async update(id: number, payload: ExpensePayload): Promise<Expense> {
    const { data } = await api.put<{ expense: Expense } | Expense>(`/expenses/${id}`, payload);
    return 'expense' in data ? data.expense : data;
  },

  async remove(id: number): Promise<void> {
    await api.delete(`/expenses/${id}`);
  },

  async addContributor(expenseId: number, user_id: number, amount: number): Promise<Expense> {
    const { data } = await api.post<{ expense: Expense } | Expense>(
      `/expenses/${expenseId}/contributors`,
      {
        user_id,
        amount,
      }
    );
    return 'expense' in data ? data.expense : data;
  },

  async removeContributor(expenseId: number, userId: number): Promise<Expense> {
    const { data } = await api.delete<{ expense: Expense } | Expense>(
      `/expenses/${expenseId}/contributors/${userId}`
    );
    return 'expense' in data ? data.expense : data;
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
    const { data } = await api.get<{ categories: Category[] } | Category[]>('/categories', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return Array.isArray(data) ? data : data.categories;
  },

  async create(payload: {
    householdId?: number | null;
    name: string;
    color: string;
    icon: string;
    budget?: number | null;
  }): Promise<Category> {
    const { data } = await api.post<{ category: Category } | Category>('/categories', payload);
    return 'category' in data ? data.category : data;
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
    const { data } = await api.put<{ category: Category } | Category>(`/categories/${id}`, payload);
    return 'category' in data ? data.category : data;
  },

  async setBudget(
    id: number,
    payload: { householdId?: number | null; amount: number | null }
  ): Promise<Category> {
    const { data } = await api.put<{ category: Category } | Category>(
      `/categories/${id}/budget`,
      payload
    );
    return 'category' in data ? data.category : data;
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
