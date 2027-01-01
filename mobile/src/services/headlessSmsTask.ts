import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import {
  expensesApi,
  getCachedCategories,
  getStoredToken,
} from './api';
import { parseBankNotification } from './notificationParser';
import { sendAutoAddedExpenseNotification } from './notifications';
import { formatSignedInr } from '../utils/formatCurrency';

export const HEADLESS_SMS_TASK_NAME = 'BankSmsAutoAddTask';
export const ACTIVE_CONTEXT_KEY = 'expense_tracker_active_context';
const AUTO_ADDED_REFS_KEY = 'expense_tracker_auto_added_refs';
const MAX_REMEMBERED_REFS = 100;

export interface ActiveContext {
  userId: number;
  householdId: number;
  enableContributors: boolean;
}

interface HeadlessSmsTaskData {
  sender?: string;
  text?: string;
  source?: string;
}

export async function saveActiveContext(ctx: ActiveContext): Promise<void> {
  try {
    await AsyncStorage.setItem(ACTIVE_CONTEXT_KEY, JSON.stringify(ctx));
  } catch {
    // Ignore storage write failures
  }
}

export async function clearActiveContext(): Promise<void> {
  try {
    await AsyncStorage.removeItem(ACTIVE_CONTEXT_KEY);
  } catch {
    // Ignore storage delete failures
  }
}

async function getActiveContext(): Promise<ActiveContext | null> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveContext>;
    if (
      typeof parsed.userId === 'number' &&
      typeof parsed.householdId === 'number'
    ) {
      return {
        userId: parsed.userId,
        householdId: parsed.householdId,
        enableContributors: parsed.enableContributors !== false,
      };
    }
  } catch {
    // Ignore parse errors
  }
  return null;
}

async function hasSeenRef(refId: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(AUTO_ADDED_REFS_KEY);
    if (!raw) return false;
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.includes(refId);
  } catch {
    return false;
  }
}

async function rememberRef(refId: string): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(AUTO_ADDED_REFS_KEY);
    const prev: string[] = raw ? JSON.parse(raw) : [];
    const next = Array.isArray(prev)
      ? [refId, ...prev.filter((r) => r !== refId)].slice(0, MAX_REMEMBERED_REFS)
      : [refId];
    await AsyncStorage.setItem(AUTO_ADDED_REFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage write errors
  }
}

async function notifyFallbackReview(bodyText: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Expense Detected — Tap to Review',
        body: bodyText,
        sound: 'default',
      },
      trigger: { channelId: 'expense-auto-added' },
    });
  } catch {
    // Ignore notification failures in restricted contexts
  }
}

/**
 * Headless background SMS auto-add task (Android only).
 * - Parses the incoming bank notification 100% locally via `shared/sms-parser`.
 * - Sends ONLY the structured expense JSON to POST /api/expenses (never raw SMS).
 * - Fires a tappable "Expense Auto-Added" notification pointing to /expenses/:id.
 * - Falls back gracefully to a review notification if offline / JWT expired / unverified.
 */
export async function headlessSmsTask(data?: HeadlessSmsTaskData): Promise<void> {
  const text = typeof data?.text === 'string' ? data.text.trim() : '';
  const sender = typeof data?.sender === 'string' ? data.sender.trim() : null;
  if (!text) {
    return;
  }

  const categories = await getCachedCategories();
  const parsed = parseBankNotification(text, categories, sender);

  // Silently ignore OTPs, promos, non-refund credits, reversals, upcoming pre-notices
  const isBookable =
    parsed.isTransaction &&
    (parsed.isDebit || parsed.isRefund) &&
    parsed.amount !== null &&
    parsed.amount !== 0;

  if (!isBookable || parsed.amount === null) {
    return;
  }

  const fallbackDesc = parsed.isRefund ? 'Bank Refund' : 'Bank Expense';
  const preview = `${formatSignedInr(parsed.amount)} · ${parsed.description || fallbackDesc} (${parsed.suggestedCategoryName})`;

  // Deduplicate by bank/UPI/UMRN refId across repeated notifications
  if (parsed.refId && (await hasSeenRef(parsed.refId))) {
    return;
  }

  if (!parsed.canAutoBook) {
    await notifyFallbackReview(`${preview} — Unverified sender, open app to review`);
    return;
  }

  const [token, ctx] = await Promise.all([getStoredToken(), getActiveContext()]);
  if (!token || !ctx) {
    await notifyFallbackReview(`${preview} — Sign in to auto-add`);
    return;
  }

  try {
    const payload = {
      householdId: ctx.householdId,
      amount: parsed.amount,
      description: parsed.description || fallbackDesc,
      date: parsed.date,
      categoryId: parsed.categoryId,
      ...(ctx.enableContributors
        ? { contributors: [{ user_id: ctx.userId, amount: parsed.amount }] }
        : {}),
    };

    const created = await expensesApi.create(payload);
    if (parsed.refId) {
      await rememberRef(parsed.refId);
    }

    await sendAutoAddedExpenseNotification({
      expenseId: created.id,
      description: created.description || parsed.description,
      amount: Number(created.amount ?? parsed.amount),
      categoryName: created.category_name ?? parsed.suggestedCategoryName,
    });
  } catch {
    await notifyFallbackReview(`${preview} — Could not auto-add (open app to retry)`);
  }
}
