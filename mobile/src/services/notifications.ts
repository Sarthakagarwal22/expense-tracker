import { Alert, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { formatSignedInr } from '../utils/formatCurrency';

export type NotificationPermissionStatus =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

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

function isWebNotificationSupported(): boolean {
  return (
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    'Notification' in window
  );
}

/** Reads current notification permission without triggering a browser prompt. */
export async function getNotificationPermissionStatus(): Promise<NotificationPermissionStatus> {
  if (Platform.OS === 'web') {
    if (!isWebNotificationSupported()) {
      return 'unsupported';
    }
    return window.Notification.permission;
  }

  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return 'granted';
    if (current.canAskAgain === false) return 'denied';
    return 'default';
  } catch {
    return 'unsupported';
  }
}

/**
 * Explicitly requests notification permission.
 * On iOS 16.4+ PWAs and Safari, this MUST be called directly from a button tap.
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionStatus> {
  if (Platform.OS === 'web') {
    if (!isWebNotificationSupported()) {
      return 'unsupported';
    }
    try {
      return await window.Notification.requestPermission();
    } catch {
      return window.Notification.permission;
    }
  }

  const init = await initializeNotifications();
  if (init.granted) return 'granted';
  return getNotificationPermissionStatus();
}

/**
 * Displays a local notification on web via the Service Worker (`registration.showNotification`)
 * so it works reliably on iOS 16.4+ Home Screen PWAs and Android Chrome.
 */
async function showWebNotification(
  title: string,
  options: NotificationOptions
): Promise<boolean> {
  if (!isWebNotificationSupported() || window.Notification.permission !== 'granted') {
    return false;
  }

  // Prefer Service Worker registration (required for mobile PWAs)
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const existing = await navigator.serviceWorker.getRegistration();
      if (existing) {
        await existing.showNotification(title, options);
        return true;
      }
      const registered = await navigator.serviceWorker.register('/sw.js');
      const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<ServiceWorkerRegistration>((resolve) =>
          setTimeout(() => resolve(registered), 2000)
        ),
      ]);
      await ready.showNotification(title, options);
      return true;
    } catch (err) {
      console.warn('[Notifications] Service Worker showNotification failed:', err);
    }
  }

  // Desktop fallback when no Service Worker is active (e.g. local dev)
  try {
    new window.Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Initializes local push notifications and requests permission on iOS & Android 13+.
 * On web, only checks permission (iOS requires a user tap via requestNotificationPermission).
 */
export async function initializeNotifications(): Promise<NotificationInitResult> {
  if (Platform.OS === 'web') {
    const status = await getNotificationPermissionStatus();
    return { granted: status === 'granted' };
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
 * Tapping the notification opens `/expenses/:expenseId` directly for review or editing.
 */
export async function sendAutoAddedExpenseNotification(
  input: AutoAddedNotificationInput
): Promise<boolean> {
  const isRefund = Number(input.amount) < 0;
  const safeDescription =
    input.description.trim() || (isRefund ? 'Bank Refund' : 'Bank Expense');
  const formattedAmount = formatSignedInr(input.amount);
  const categorySuffix = input.categoryName
    ? ` (${input.categoryName})`
    : '';
  const title = isRefund ? 'Refund Auto-Added' : 'Expense Auto-Added';
  const bodyText = `${formattedAmount} · ${safeDescription}${categorySuffix} — Tap to view or edit`;

  if (Platform.OS === 'web') {
    return showWebNotification(title, {
      body: bodyText,
      tag: `expense-auto-added-${input.expenseId}`,
      data: {
        type: AUTO_ADDED_TYPE,
        expenseId: input.expenseId,
        url: `/expenses/${input.expenseId}`,
      },
    });
  }

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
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

/** Sends a test local notification so the user can verify banner + click delivery. */
export async function sendTestNotification(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return showWebNotification('Notifications Enabled', {
      body: 'Auto-added expenses will appear here. Tap them anytime to review or edit.',
      tag: 'expense-tracker-test',
      data: { url: '/' },
    });
  }

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Notifications Enabled',
        body: 'Auto-added expenses will appear here. Tap them anytime to review or edit.',
        sound: 'default',
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: AUTO_ADDED_CHANNEL_ID }
          : null,
    });
    return true;
  } catch {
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
 * Subscribes to taps on auto-added expense notifications (native cold/warm taps
 * and web Service Worker `notificationclick` postMessages).
 */
export function subscribeToExpenseNotificationTaps(
  onOpenExpense: (expenseId: number) => void
): () => void {
  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return () => {};
    }
    const handleMessage = (event: MessageEvent) => {
      const payload = event.data as
        | { type?: unknown; expenseId?: unknown }
        | undefined;
      if (!payload || payload.type !== AUTO_ADDED_TYPE) {
        return;
      }
      const id = Number(payload.expenseId);
      if (Number.isInteger(id) && id > 0) {
        onOpenExpense(id);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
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
  const isRefund = Number(amount) < 0;
  const safeDescription = description.trim() || (isRefund ? 'Refund' : 'Shared expense');
  const formattedAmount = formatSignedInr(amount);

  return {
    title: isRefund ? 'Household Refund Update' : 'Household Expense Update',
    message: `${safeDescription} — ${formattedAmount}`,
  };
}
