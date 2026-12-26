import { Alert, Platform } from 'react-native';

/**
 * Displays an informational alert on native iOS/Android and web (`window.alert`).
 * Needed because `react-native-web` implements `Alert.alert` as a no-op.
 */
export function showAlert(title: string, message?: string): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const full = message ? `${title}\n\n${message}` : title;
    window.alert(full);
    return;
  }
  Alert.alert(title, message);
}

/**
 * Displays a confirmation dialog with Cancel + Confirm buttons on both
 * native iOS/Android (`Alert.alert`) and web (`window.confirm`).
 */
export function confirmAction(options: {
  title: string;
  message: string;
  confirmText?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}): void {
  const {
    title,
    message,
    confirmText = 'Confirm',
    destructive = false,
    onConfirm,
  } = options;

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const accepted = window.confirm(`${title}\n\n${message}`);
    if (accepted) {
      void onConfirm();
    }
    return;
  }

  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: confirmText,
      style: destructive ? 'destructive' : 'default',
      onPress: () => {
        void onConfirm();
      },
    },
  ]);
}
