import { Alert, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

export interface NotificationInitResult {
  granted: boolean;
}

export interface FormattedExpenseNotification {
  title: string;
  message: string;
}

export interface AutoAddedNotificationInput {
  expenseId: number;
  description: string;
  amount: number;
  categoryName?: string | null;
}

const AUTO_ADDED_CHANNEL_ID = 'expense-auto-added';
const AUTO_ADDED_TYPE = 'auto_added_expense';

// Show banner & play sound even when the app is in the foreground (native only)
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Initializes local push notifications and requests permission on iOS & Android 13+.
 * On web, uses the browser Notification API when available.
 */
export async function initializeNotifications(): Promise<NotificationInitResult> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return { granted: window.Notification.permission === 'granted' };
    }
    return { granted: false };
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(AUTO_ADDED_CHANNEL_ID, {
        name: 'Auto-Added Expenses',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 200, 120, 200],
      });
    }

    const current = await Notifications.getPermissionsAsync();
    if (current.granted) {
      return { granted: true };
    }

    const requested = await Notifications.requestPermissionsAsync();
    return { granted: requested.granted };
  } catch (error) {
    console.warn('[Notifications] Initialization failed:', error);
    return { granted: false };
  }
}

/**
 * Fires an immediate local push notification when an SMS expense is auto-added.
 * Tapping the notification opens the expense directly for review or editing.
 */
export async function sendAutoAddedExpenseNotification(
  input: AutoAddedNotificationInput
): Promise<boolean> {
  const safeDescription = input.description.trim() || 'Bank Expense';
  const formattedAmount = Number.isFinite(input.amount)
    ? input.amount.toFixed(2)
    : '0.00';
  const categorySuffix = input.categoryName
    ? ` (${input.categoryName})`
    : '';
  const bodyText = `₹${formattedAmount} · ${safeDescription}${categorySuffix} — Tap to view or edit`;

  if (Platform.OS === 'web') {
    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      try {
        new window.Notification('Expense Auto-Added', { body: bodyText });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Expense Auto-Added',
        body: bodyText,
        sound: 'default',
        data: {
          type: AUTO_ADDED_TYPE,
          expenseId: input.expenseId,
        },
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: AUTO_ADDED_CHANNEL_ID }
          : null,
    });
    return true;
  } catch (error) {
    console.warn('[Notifications] Failed to send auto-added notification:', error);
    return false;
  }
}

function extractExpenseId(
  response: Notifications.NotificationResponse | null
): number | null {
  const data = response?.notification.request.content.data as
    | { type?: unknown; expenseId?: unknown }
    | undefined;
  if (!data || data.type !== AUTO_ADDED_TYPE) {
    return null;
  }
  const id = Number(data.expenseId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Subscribes to taps on auto-added expense notifications (both cold-start and
 * warm/foreground taps) and invokes `onOpenExpense(expenseId)`.
 */
export function subscribeToExpenseNotificationTaps(
  onOpenExpense: (expenseId: number) => void
): () => void {
  if (Platform.OS === 'web') {
    return () => {};
  }

  let lastHandledId: string | null = null;

  const handleResponse = (
    response: Notifications.NotificationResponse | null
  ) => {
    if (!response) {
      return;
    }
    const notifId = response.notification.request.identifier;
    if (lastHandledId === notifId) {
      return;
    }
    const expenseId = extractExpenseId(response);
    if (expenseId !== null) {
      lastHandledId = notifId;
      onOpenExpense(expenseId);
    }
  };

  // Cold-start tap (app was closed or killed when user tapped notification)
  try {
    handleResponse(Notifications.getLastNotificationResponse());
  } catch {
    // Ignore unsupported environments
  }

  const subscription =
    Notifications.addNotificationResponseReceivedListener(handleResponse);

  return () => {
    subscription.remove();
  };
}

/**
 * Displays a foreground in-app notification alert for manual expense updates.
 */
export function notifyExpenseUpdate(title: string, message: string): void {
  if (Platform.OS === 'web') {
    return;
  }
  Alert.alert(title, message);
}

/**
 * Formats an expense description and amount into a standardized notification payload.
 */
export function formatExpenseNotification(
  description: string,
  amount: number
): FormattedExpenseNotification {
  const safeDescription = description.trim() || 'Shared expense';
  const formattedAmount = Number.isFinite(amount) ? amount.toFixed(2) : '0.00';

  return {
    title: 'Household Expense Update',
    message: `${safeDescription} — ₹${formattedAmount}`,
  };
}
