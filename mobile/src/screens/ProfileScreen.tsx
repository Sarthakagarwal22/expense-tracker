import React, { useEffect, useState } from 'react';
import {
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { confirmAction, showAlert } from '../services/dialog';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
  sendTestNotification,
  type NotificationPermissionStatus,
} from '../services/notifications';
import type { Household, User } from '../types';

export interface ProfileScreenProps {
  user: User;
  household: Household | null;
  onOpenAutomation: () => void;
  onLogout: () => void;
}

function getInitial(name?: string | null, email?: string | null): string {
  const source = name?.trim() || email?.trim() || '?';
  return source.charAt(0).toUpperCase();
}

/** User profile screen displaying name, email, automation setup entry, and logout. */
export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  user,
  household,
  onOpenAutomation,
  onLogout,
}) => {
  const [notifStatus, setNotifStatus] =
    useState<NotificationPermissionStatus>('default');
  const [notifBusy, setNotifBusy] = useState(false);

  useEffect(() => {
    void getNotificationPermissionStatus().then(setNotifStatus);
  }, []);

  const handleEnableNotifications = async () => {
    if (notifBusy) return;
    setNotifBusy(true);
    try {
      const next = await requestNotificationPermission();
      setNotifStatus(next);
      if (next === 'granted') {
        await sendTestNotification();
      } else if (next === 'denied') {
        showAlert(
          'Notifications Blocked',
          'Please allow notifications for this app in your browser or device settings.'
        );
      } else if (next === 'unsupported') {
        showAlert(
          'Not Supported',
          'On iPhone/iPad (iOS 16.4+), add this site to your Home Screen first and open it from there to enable notifications.'
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleSendTestNotification = async () => {
    if (notifBusy) return;
    setNotifBusy(true);
    try {
      const sent = await sendTestNotification();
      if (!sent) {
        showAlert(
          'Could Not Send',
          'Check that notifications are allowed in your browser or device settings.'
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleLogoutPress = () => {
    confirmAction({
      title: 'Logout',
      message: 'Are you sure you want to log out?',
      confirmText: 'Logout',
      destructive: true,
      onConfirm: onLogout,
    });
  };

  const platformLabel =
    Platform.OS === 'ios'
      ? 'Apple Shortcuts (iOS)'
      : 'Notification Listener (Android)';

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.profileCard}>
          {user.picture ? (
            <Image source={{ uri: user.picture }} style={styles.avatarImage} />
          ) : (
            <View style={styles.avatarFallback}>
              <Text style={styles.avatarText}>
                {getInitial(user.name, user.email)}
              </Text>
            </View>
          )}
          <Text style={styles.userName}>{user.name}</Text>
          <Text style={styles.userEmail}>{user.email}</Text>
          {household ? (
            <View style={styles.householdBadge}>
              <Text style={styles.householdBadgeText}>
                🏠 {household.name}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Notifications</Text>
            <View
              style={[
                styles.statusBadge,
                notifStatus === 'granted'
                  ? styles.statusGranted
                  : notifStatus === 'denied'
                  ? styles.statusDenied
                  : styles.statusDefault,
              ]}
            >
              <Text
                style={[
                  styles.statusBadgeText,
                  notifStatus === 'granted'
                    ? styles.statusGrantedText
                    : notifStatus === 'denied'
                    ? styles.statusDeniedText
                    : styles.statusDefaultText,
                ]}
              >
                {notifStatus === 'granted'
                  ? 'Enabled'
                  : notifStatus === 'denied'
                  ? 'Blocked'
                  : notifStatus === 'unsupported'
                  ? 'Unsupported'
                  : 'Off'}
              </Text>
            </View>
          </View>
          <Text style={styles.sectionDesc}>
            Get a notification whenever an expense is auto-added from a bank SMS
            — tap it to jump straight to that expense and review or edit.
            {Platform.OS === 'web'
              ? ' On iOS 16.4+, open this app from your Home Screen icon to enable.'
              : ''}
          </Text>

          {notifStatus === 'granted' ? (
            <TouchableOpacity
              style={styles.notifSecondaryBtn}
              onPress={() => void handleSendTestNotification()}
              disabled={notifBusy}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Send Test Notification"
            >
              <Text style={styles.notifSecondaryBtnText}>
                {notifBusy ? 'Sending...' : 'Send Test Notification'}
              </Text>
            </TouchableOpacity>
          ) : notifStatus === 'denied' ? (
            <Text style={styles.notifHint}>
              Notifications are blocked. Re-enable them in your browser or OS
              settings for this site/app.
            </Text>
          ) : (
            <TouchableOpacity
              style={styles.notifPrimaryBtn}
              onPress={() => void handleEnableNotifications()}
              disabled={notifBusy}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Enable Notifications"
            >
              <Text style={styles.notifPrimaryBtnText}>
                {notifBusy ? 'Requesting...' : 'Enable Notifications'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Expense Automation</Text>
          <Text style={styles.sectionDesc}>
            Automatically capture and classify bank SMS or email alerts locally
            on your device so you can log expenses in one tap.
          </Text>
          <TouchableOpacity
            style={styles.automationButton}
            onPress={onOpenAutomation}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Add Automation"
          >
            <View style={styles.automationLeft}>
              <Text style={styles.automationIcon}>⚡</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.automationTitle}>Add Automation</Text>
                <Text style={styles.automationSubtitle}>{platformLabel}</Text>
              </View>
            </View>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.logoutButton}
          onPress={handleLogoutPress}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Logout"
        >
          <Text style={styles.logoutButtonText}>Logout</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  container: {
    padding: 16,
    paddingBottom: 32,
    gap: 16,
  },
  profileCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  avatarImage: {
    width: 84,
    height: 84,
    borderRadius: 42,
    marginBottom: 14,
  },
  avatarFallback: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#e0e7ff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  avatarText: {
    fontSize: 34,
    fontWeight: '700',
    color: '#4338ca',
  },
  userName: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 4,
    textAlign: 'center',
  },
  userEmail: {
    fontSize: 14,
    color: '#64748b',
    textAlign: 'center',
  },
  householdBadge: {
    marginTop: 12,
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  householdBadgeText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  sectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusGranted: {
    backgroundColor: '#dcfce7',
  },
  statusDenied: {
    backgroundColor: '#fee2e2',
  },
  statusDefault: {
    backgroundColor: '#f1f5f9',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusGrantedText: {
    color: '#15803d',
  },
  statusDeniedText: {
    color: '#b91c1c',
  },
  statusDefaultText: {
    color: '#475569',
  },
  notifPrimaryBtn: {
    backgroundColor: '#4f46e5',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifPrimaryBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  notifSecondaryBtn: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifSecondaryBtnText: {
    color: '#0f172a',
    fontSize: 14,
    fontWeight: '600',
  },
  notifHint: {
    fontSize: 12,
    color: '#b91c1c',
    lineHeight: 17,
  },
  sectionDesc: {
    fontSize: 13,
    color: '#64748b',
    lineHeight: 19,
  },
  automationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#eef2ff',
    borderWidth: 1,
    borderColor: '#c7d2fe',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  automationLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  automationIcon: {
    fontSize: 22,
  },
  automationTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#312e81',
  },
  automationSubtitle: {
    fontSize: 12,
    color: '#4338ca',
    marginTop: 2,
  },
  chevron: {
    fontSize: 22,
    color: '#4338ca',
    fontWeight: '600',
    marginLeft: 8,
  },
  logoutButton: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  logoutButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#dc2626',
  },
});
