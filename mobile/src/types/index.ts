export interface User {
  id: number;
  google_id?: string;
  email: string;
  name: string;
  picture: string | null;
  created_at?: string;
}

export interface HouseholdMember {
  id: number;
  name: string;
  email: string;
  picture: string | null;
  role: 'admin' | 'member';
  joined_at: string;
}

export interface JoinRequest {
  id: number;
  household_id: number;
  user_id: number;
  status: 'pending' | 'approved' | 'rejected';
  household_name?: string | null;
  name?: string;
  email?: string;
  picture?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface Household {
  id: number;
  name: string;
  invite_code?: string | null;
  enable_contributors?: boolean;
  created_by: number | null;
  created_at: string;
  role: 'admin' | 'member';
  member_count: number;
  members?: HouseholdMember[];
  pending_requests?: JoinRequest[];
}

export interface Category {
  id: number;
  name: string;
  color: string;
  icon: string;
  household_id?: number | null;
  created_by: number | null;
  is_default?: boolean;
  budget?: number | null;
  spent?: number;
  expense_count?: number;
  created_at?: string;
}

export interface BudgetAlertItem {
  category_id: number;
  name: string;
  color: string;
  icon: string;
  budget: number;
  spent: number;
  remaining: number;
  count: number;
  percentage: number;
}

export interface ExpenseContributor {
  id?: number;
  user_id: number;
  amount: number;
  name?: string;
  email?: string;
  picture?: string | null;
}

export interface Expense {
  id: number;
  household_id: number;
  amount: number;
  description: string;
  date: string;
  category_id: number | null;
  category_name?: string | null;
  category_color?: string | null;
  category_icon?: string | null;
  created_by: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at?: string | null;
  contributors: ExpenseContributor[];
}

export interface CategoryBreakdownItem {
  category_id: number | null;
  name: string;
  color: string;
  icon: string;
  total: number;
  count: number;
  percentage: number;
}

export interface UserContributionItem {
  user_id: number;
  name: string;
  email: string;
  picture: string | null;
  total_contributed: number;
  expense_count: number;
  percentage: number;
}

export interface DashboardStats {
  totalSpent: number;
  expenseCount: number;
  averageExpense: number;
  categoryBreakdown: CategoryBreakdownItem[];
  userContributions: UserContributionItem[];
  budgetAlerts?: BudgetAlertItem[];
}

export interface SpendingTrendPoint {
  label: string;
  period_start: string;
  total: number;
  count: number;
}

export interface DashboardSummary {
  period: 'weekly' | 'monthly';
  trends: SpendingTrendPoint[];
  recentExpenses: Expense[];
}

export interface PaginationMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface ExpensePayload {
  householdId?: number;
  amount?: number;
  description?: string;
  date?: string;
  categoryId?: number | null;
  contributors?: { user_id: number; amount: number }[];
}

export interface PendingExpenseAction {
  localId: string;
  payload: ExpensePayload;
  createdAt: string;
}

export interface ExpensePrefill {
  amount?: number;
  description?: string;
  date?: string;
  categoryId?: number | null;
  sourceNote?: string;
}

export type SmsSenderTrust = 'BANK' | 'COMMERCIAL' | 'UNTRUSTED' | 'ABSENT';

export type SmsKind =
  | 'debit'
  | 'refund'
  | 'credit'
  | 'card_bill'
  | 'reversal'
  | 'upcoming'
  | 'financial_unparsed'
  | 'non_financial';

export interface ParsedBankExpense {
  isTransaction: boolean;
  isDebit: boolean;
  isRefund?: boolean;
  canAutoBook: boolean;
  smsKind: SmsKind;
  sender: string | null;
  senderTrust: SmsSenderTrust;
  refId: string | null;
  amount: number | null;
  description: string;
  date: string;
  accountHint: string | null;
  suggestedCategoryName: string;
  categoryId: number | null;
  confidence: 'high' | 'medium' | 'low';
  rawText: string;
  reason?: string;
}

import type { NavigatorScreenParams } from '@react-navigation/native';

export type RootStackParamList = {
  Login: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  Profile: undefined;
  Automation: undefined;
  AddExpense: { expense?: Expense; prefill?: ExpensePrefill } | undefined;
  ExpenseDetail: { expenseId: number };
};

export type MainTabParamList = {
  Dashboard: undefined;
  Expenses: undefined;
  Stats: undefined;
  Categories: undefined;
  Households: undefined;
};
