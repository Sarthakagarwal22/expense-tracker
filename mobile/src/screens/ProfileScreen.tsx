import React from 'react';
import {
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { confirmAction } from '../services/dialog';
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
