import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { authApi } from '../services/api';
import type { Household, JoinRequest, User } from '../types';

export interface HouseholdOnboardingScreenProps {
  user: User;
  onHouseholdReady: (household: Household) => Promise<void>;
  onLogout: () => void;
}

type OnboardingMode = 'choose' | 'create' | 'join';

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object') {
    const maybeAxios = err as {
      response?: { data?: { error?: string; message?: string } };
      message?: string;
    };
    if (maybeAxios.response?.data?.error) {
      return maybeAxios.response.data.error;
    }
    if (maybeAxios.response?.data?.message) {
      return maybeAxios.response.data.message;
    }
    if (maybeAxios.message) {
      return maybeAxios.message;
    }
  }
  return fallback;
}

/** Onboarding screen asking new users to create a household or request to join one. */
export const HouseholdOnboardingScreen: React.FC<
  HouseholdOnboardingScreenProps
> = ({ user, onHouseholdReady, onLogout }) => {
  const [mode, setMode] = useState<OnboardingMode>('choose');
  const [householdName, setHouseholdName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const firstName = (user.name || '').split(' ')[0] || 'there';

  const loadRequestsAndStatus = useCallback(
    async (checkApproval = false) => {
      try {
        if (checkApproval) {
          const meData = await authApi.getMe();
          if (meData.households && meData.households.length > 0) {
            await onHouseholdReady(meData.households[0]);
            return;
          }
        }
        const list = await authApi.getMyJoinRequests();
        setRequests(list);
      } catch {
        // Ignore transient failures
      }
    },
    [onHouseholdReady]
  );

  useEffect(() => {
    void loadRequestsAndStatus(false);
  }, [loadRequestsAndStatus]);

  const handleRefreshStatus = async () => {
    setError(null);
    setInfo(null);
    setRefreshing(true);
    try {
      await loadRequestsAndStatus(true);
      setInfo('Status updated.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCancelRequest = async (requestId: number) => {
    setError(null);
    setInfo(null);
    setCancellingId(requestId);
    try {
      await authApi.cancelJoinRequest(requestId);
      setRequests((prev) => prev.filter((r) => r.id !== requestId));
      setInfo('Join request cancelled.');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to cancel join request.'));
    } finally {
      setCancellingId(null);
    }
  };

  const handleCreate = async () => {
    const trimmed = householdName.trim();
    if (!trimmed) {
      setError('Please enter a name for your household.');
      return;
    }

    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const household = await authApi.createHousehold(trimmed);
      await onHouseholdReady(household);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create household.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleJoin = async () => {
    const trimmed = inviteCode.trim().toUpperCase();
    if (!trimmed) {
      setError('Please enter an invite code.');
      return;
    }

    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const { request, alreadyPending } = await authApi.joinHousehold(trimmed);
      setInviteCode('');
      setMode('choose');
      await loadRequestsAndStatus(false);
      setInfo(
        alreadyPending
          ? `Your request to join "${request.household_name ?? 'this household'}" is already pending admin approval.`
          : `Request sent to "${request.household_name ?? 'the household'}". Waiting for admin approval.`
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to submit join request.'));
    } finally {
      setSubmitting(false);
    }
  };

  const pendingRequests = requests.filter((r) => r.status === 'pending');

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.card}>
        <Text style={styles.icon}>🏠</Text>
        <Text style={styles.title}>Welcome, {firstName}!</Text>
        <Text style={styles.subtitle}>
          {mode === 'choose'
            ? 'Create a new household or request to join an existing one.'
            : mode === 'create'
              ? 'Give your household a name. You can invite others after creating it.'
              : 'Enter the invite code. A household admin must approve your request.'}
        </Text>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {info ? <Text style={styles.infoText}>{info}</Text> : null}

        {pendingRequests.length > 0 && (
          <View style={styles.pendingBox}>
            <View style={styles.pendingHeader}>
              <Text style={styles.pendingTitle}>Pending Approval</Text>
              <TouchableOpacity
                onPress={handleRefreshStatus}
                disabled={refreshing}
              >
                <Text style={styles.linkText}>
                  {refreshing ? 'Checking...' : 'Check Status'}
                </Text>
              </TouchableOpacity>
            </View>
            {pendingRequests.map((req) => (
              <View key={req.id} style={styles.pendingRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.pendingName}>
                    {req.household_name || `Household #${req.household_id}`}
                  </Text>
                  <Text style={styles.pendingMeta}>Waiting for admin approval</Text>
                </View>
                <TouchableOpacity
                  onPress={() => handleCancelRequest(req.id)}
                  disabled={cancellingId === req.id}
                >
                  <Text style={styles.cancelText}>
                    {cancellingId === req.id ? '...' : 'Cancel'}
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {mode === 'choose' && (
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => {
                setError(null);
                setInfo(null);
                setMode('create');
              }}
            >
              <Text style={styles.primaryButtonText}>Create a Household</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => {
                setError(null);
                setInfo(null);
                setMode('join');
              }}
            >
              <Text style={styles.secondaryButtonText}>
                Request to Join a Household
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {mode === 'create' && (
          <View style={styles.actions}>
            <TextInput
              style={styles.input}
              placeholder="Household name (e.g. Family Home)"
              placeholderTextColor="#64748b"
              value={householdName}
              onChangeText={setHouseholdName}
              editable={!submitting}
              autoFocus
            />
            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={[styles.secondaryButton, styles.backButton]}
                onPress={() => {
                  setError(null);
                  setMode('choose');
                }}
                disabled={submitting}
              >
                <Text style={styles.secondaryButtonText}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryButton, styles.flexButton]}
                onPress={handleCreate}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.primaryButtonText}>Create</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        {mode === 'join' && (
          <View style={styles.actions}>
            <TextInput
              style={[styles.input, styles.codeInput]}
              placeholder="Invite code (e.g. A1B2C3D4)"
              placeholderTextColor="#64748b"
              value={inviteCode}
              onChangeText={(text) => setInviteCode(text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!submitting}
              autoFocus
            />
            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={[styles.secondaryButton, styles.backButton]}
                onPress={() => {
                  setError(null);
                  setMode('choose');
                }}
                disabled={submitting}
              >
                <Text style={styles.secondaryButtonText}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primaryButton, styles.flexButton]}
                onPress={handleJoin}
                disabled={submitting}
              >
                {submitting ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.primaryButtonText}>Send Request</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}

        <View style={styles.footer}>
          <Text style={styles.footerEmail} numberOfLines={1}>
            {user.email}
          </Text>
          <TouchableOpacity onPress={onLogout}>
            <Text style={styles.logoutText}>Log out</Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b1120',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: '#1e293b',
    shadowColor: '#000000',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  icon: {
    fontSize: 40,
    textAlign: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#f8fafc',
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  errorText: {
    backgroundColor: '#450a0a',
    color: '#f87171',
    padding: 10,
    borderRadius: 8,
    fontSize: 13,
    marginBottom: 14,
    overflow: 'hidden',
  },
  infoText: {
    backgroundColor: '#052e16',
    color: '#4ade80',
    padding: 10,
    borderRadius: 8,
    fontSize: 13,
    marginBottom: 14,
    overflow: 'hidden',
  },
  pendingBox: {
    backgroundColor: '#0b1120',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 12,
    marginBottom: 16,
    gap: 8,
  },
  pendingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pendingTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#f8fafc',
  },
  pendingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pendingName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#f8fafc',
  },
  pendingMeta: {
    fontSize: 12,
    color: '#94a3b8',
  },
  linkText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#818cf8',
  },
  cancelText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#f87171',
  },
  actions: {
    gap: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#f8fafc',
    backgroundColor: '#111827',
  },
  codeInput: {
    letterSpacing: 2,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  backButton: {
    paddingHorizontal: 20,
  },
  flexButton: {
    flex: 1,
  },
  primaryButton: {
    backgroundColor: '#818cf8',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 15,
  },
  secondaryButton: {
    backgroundColor: '#1e293b',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  secondaryButtonText: {
    color: '#f8fafc',
    fontWeight: '600',
    fontSize: 15,
  },
  footer: {
    marginTop: 22,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  footerEmail: {
    flex: 1,
    fontSize: 12,
    color: '#94a3b8',
  },
  logoutText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#818cf8',
  },
});
