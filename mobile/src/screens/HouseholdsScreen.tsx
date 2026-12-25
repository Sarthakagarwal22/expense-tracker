import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { authApi } from '../services/api';
import type { Household } from '../types';

export interface HouseholdsScreenProps {
  households: Household[];
  activeHouseholdId: number | null;
  currentUserId: number;
  onSelectHousehold: (id: number) => void;
  onRefresh: () => Promise<void>;
}

interface InviteFormState {
  email: string;
  role: 'member' | 'admin';
}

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

function getInitial(name?: string, email?: string): string {
  const source = (name || email || '?').trim();
  return source ? source.charAt(0).toUpperCase() : '?';
}

/**
 * Household management screen with create/join-request forms, shareable invite
 * codes, admin join-request approvals, email invites, and member removal/leave.
 */
export const HouseholdsScreen: React.FC<HouseholdsScreenProps> = ({
  households,
  activeHouseholdId,
  currentUserId,
  onSelectHousehold,
  onRefresh,
}) => {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reviewingRequestId, setReviewingRequestId] = useState<number | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [updatingSettingsId, setUpdatingSettingsId] = useState<number | null>(null);
  const [invitingId, setInvitingId] = useState<number | null>(null);
  const [inviteForms, setInviteForms] = useState<Record<number, InviteFormState>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const getInviteForm = (householdId: number): InviteFormState =>
    inviteForms[householdId] ?? { email: '', role: 'member' };

  const updateInviteForm = (householdId: number, patch: Partial<InviteFormState>) => {
    setInviteForms((prev) => ({
      ...prev,
      [householdId]: {
        ...(prev[householdId] ?? { email: '', role: 'member' }),
        ...patch,
      },
    }));
  };

  const handlePullToRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  const handleCreateHousehold = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Please enter a household name.');
      setSuccess(null);
      return;
    }

    setError(null);
    setSuccess(null);
    setCreating(true);
    try {
      const created = await authApi.createHousehold(trimmed);
      setName('');
      await onRefresh();
      onSelectHousehold(created.id);
      setSuccess(`Household "${created.name}" created.`);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create household.'));
    } finally {
      setCreating(false);
    }
  };

  const handleJoinHousehold = async () => {
    const trimmed = joinCode.trim().toUpperCase();
    if (!trimmed) {
      setError('Please enter an invite code.');
      setSuccess(null);
      return;
    }

    setError(null);
    setSuccess(null);
    setJoining(true);
    try {
      const { request, alreadyPending } = await authApi.joinHousehold(trimmed);
      setJoinCode('');
      setSuccess(
        alreadyPending
          ? `Your request to join "${request.household_name ?? 'this household'}" is already pending admin approval.`
          : `Join request sent to "${request.household_name ?? 'the household'}". Waiting for admin approval.`
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to submit join request.'));
    } finally {
      setJoining(false);
    }
  };

  const handleShareCode = async (householdName: string, code: string) => {
    try {
      await Share.share({
        message: `Join my "${householdName}" household on Expense Tracker using invite code: ${code}`,
      });
    } catch {
      Alert.alert('Invite Code', code);
    }
  };

  const handleReviewRequest = async (
    householdId: number,
    requestId: number,
    action: 'approve' | 'reject',
    requesterName?: string
  ) => {
    setError(null);
    setSuccess(null);
    setReviewingRequestId(requestId);
    try {
      if (action === 'approve') {
        await authApi.approveJoinRequest(householdId, requestId);
      } else {
        await authApi.rejectJoinRequest(householdId, requestId);
      }
      await onRefresh();
      setSuccess(
        action === 'approve'
          ? `Approved ${requesterName || 'user'}'s request to join.`
          : `Rejected ${requesterName || 'user'}'s request.`
      );
    } catch (err) {
      setError(getErrorMessage(err, `Failed to ${action} join request.`));
    } finally {
      setReviewingRequestId(null);
    }
  };

  const handleRemoveMemberPress = (
    household: Household,
    memberId: number,
    memberName: string
  ) => {
    const isSelf = memberId === currentUserId;
    const title = isSelf ? 'Leave Household' : 'Remove Member';
    const message = isSelf
      ? `Leave "${household.name}"? Your past expense history will remain in the household.`
      : `Remove ${memberName} from "${household.name}"? Their past expense history will remain.`;

    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: isSelf ? 'Leave' : 'Remove',
        style: 'destructive',
        onPress: async () => {
          const key = `${household.id}-${memberId}`;
          setError(null);
          setSuccess(null);
          setRemovingKey(key);
          try {
            await authApi.removeMember(household.id, memberId);
            await onRefresh();
            setSuccess(
              isSelf
                ? `You left "${household.name}".`
                : `Removed ${memberName} from "${household.name}".`
            );
          } catch (err) {
            setError(
              getErrorMessage(
                err,
                isSelf ? 'Failed to leave household.' : 'Failed to remove member.'
              )
            );
          } finally {
            setRemovingKey(null);
          }
        },
      },
    ]);
  };

  const handleToggleContributors = async (household: Household, nextEnabled: boolean) => {
    setError(null);
    setSuccess(null);
    setUpdatingSettingsId(household.id);
    try {
      await authApi.updateHouseholdSettings(household.id, {
        enable_contributors: nextEnabled,
      });
      await onRefresh();
      setSuccess(
        `Expense contributors ${nextEnabled ? 'enabled' : 'disabled'} for "${household.name}".`
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to update household settings.'));
    } finally {
      setUpdatingSettingsId(null);
    }
  };

  const handleInviteMember = async (householdId: number) => {
    const form = getInviteForm(householdId);
    const trimmedEmail = form.email.trim();
    if (!trimmedEmail) {
      setError('Please enter an email address to invite.');
      setSuccess(null);
      return;
    }

    setError(null);
    setSuccess(null);
    setInvitingId(householdId);
    try {
      await authApi.inviteMember(householdId, trimmedEmail, form.role);
      updateInviteForm(householdId, { email: '', role: 'member' });
      await onRefresh();
      setSuccess(`Invited ${trimmedEmail} as ${form.role}.`);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to invite member.'));
    } finally {
      setInvitingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handlePullToRefresh}
            tintColor="#4f46e5"
          />
        }
      >
        <Text style={styles.pageTitle}>Households</Text>
        <Text style={styles.pageSubtitle}>
          Switch households, approve join requests, and manage members.
        </Text>

        {error ? <Text style={styles.errorBanner}>{error}</Text> : null}
        {success ? <Text style={styles.successBanner}>{success}</Text> : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Create New Household</Text>
          <View style={styles.inlineRow}>
            <TextInput
              style={[styles.input, styles.flexInput]}
              placeholder="Household name (e.g. Family Home)"
              placeholderTextColor="#94a3b8"
              value={name}
              onChangeText={setName}
              editable={!creating}
            />
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handleCreateHousehold}
              disabled={creating}
            >
              {creating ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={styles.primaryBtnText}>Create</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Request to Join Household</Text>
          <View style={styles.inlineRow}>
            <TextInput
              style={[styles.input, styles.flexInput, styles.codeInput]}
              placeholder="Invite code (e.g. A1B2C3D4)"
              placeholderTextColor="#94a3b8"
              value={joinCode}
              onChangeText={(text) => setJoinCode(text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!joining}
            />
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handleJoinHousehold}
              disabled={joining}
            >
              {joining ? (
                <ActivityIndicator color="#0f172a" size="small" />
              ) : (
                <Text style={styles.secondaryBtnText}>Request</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {households.map((household) => {
          const isActive = household.id === activeHouseholdId;
          const members = household.members ?? [];
          const pendingRequests = household.pending_requests ?? [];
          const inviteForm = getInviteForm(household.id);
          const isInviting = invitingId === household.id;
          const adminCount = members.filter((m) => m.role === 'admin').length;

          return (
            <View key={household.id} style={styles.card}>
              <View style={styles.householdHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.householdName}>{household.name}</Text>
                  <View style={styles.badgesRow}>
                    {isActive && (
                      <Text style={styles.activeBadge}>Active</Text>
                    )}
                    <Text
                      style={[
                        styles.roleBadge,
                        household.role === 'admin' && styles.adminBadge,
                      ]}
                    >
                      {household.role}
                    </Text>
                    <Text style={styles.metaText}>
                      {household.member_count}{' '}
                      {household.member_count === 1 ? 'member' : 'members'}
                    </Text>
                  </View>
                </View>

                {!isActive && (
                  <TouchableOpacity
                    style={styles.smallSecondaryBtn}
                    onPress={() => onSelectHousehold(household.id)}
                  >
                    <Text style={styles.secondaryBtnText}>Set Active</Text>
                  </TouchableOpacity>
                )}
              </View>

              {household.invite_code ? (
                <TouchableOpacity
                  style={styles.codeBox}
                  onPress={() =>
                    void handleShareCode(household.name, household.invite_code!)
                  }
                >
                  <Text style={styles.codeBoxLabel}>Invite Code</Text>
                  <Text style={styles.codeBoxValue}>{household.invite_code}</Text>
                  <Text style={styles.shareHint}>Share</Text>
                </TouchableOpacity>
              ) : null}

              <View style={styles.settingRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Expense Contributors</Text>
                  <Text style={styles.settingDesc}>
                    Track and split who contributed to each expense.
                  </Text>
                </View>
                {household.role === 'admin' ? (
                  <Switch
                    value={household.enable_contributors !== false}
                    onValueChange={(value) =>
                      void handleToggleContributors(household, value)
                    }
                    disabled={updatingSettingsId === household.id}
                    trackColor={{ false: '#cbd5e1', true: '#a5b4fc' }}
                    thumbColor={
                      household.enable_contributors !== false ? '#4f46e5' : '#f1f5f9'
                    }
                  />
                ) : (
                  <Text style={styles.roleBadge}>
                    {household.enable_contributors !== false ? 'Enabled' : 'Disabled'}
                  </Text>
                )}
              </View>

              {household.role === 'admin' && pendingRequests.length > 0 && (
                <View style={styles.pendingSection}>
                  <Text style={styles.sectionHeading}>
                    Pending Join Requests ({pendingRequests.length})
                  </Text>
                  {pendingRequests.map((req) => {
                    const isReviewing = reviewingRequestId === req.id;
                    return (
                      <View key={req.id} style={styles.memberRow}>
                        <View style={styles.avatar}>
                          <Text style={styles.avatarText}>
                            {getInitial(req.name, req.email)}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.memberName}>
                            {req.name || 'User'}
                          </Text>
                          <Text style={styles.memberEmail} numberOfLines={1}>
                            {req.email}
                          </Text>
                        </View>
                        <View style={styles.actionPair}>
                          <TouchableOpacity
                            style={styles.approveBtn}
                            onPress={() =>
                              void handleReviewRequest(
                                household.id,
                                req.id,
                                'approve',
                                req.name
                              )
                            }
                            disabled={isReviewing}
                          >
                            <Text style={styles.approveBtnText}>Approve</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.rejectBtn}
                            onPress={() =>
                              void handleReviewRequest(
                                household.id,
                                req.id,
                                'reject',
                                req.name
                              )
                            }
                            disabled={isReviewing}
                          >
                            <Text style={styles.rejectBtnText}>Reject</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}

              {members.length > 0 && (
                <View style={styles.membersSection}>
                  <Text style={styles.sectionHeading}>Members</Text>
                  {members.map((member) => {
                    const isSelf = member.id === currentUserId;
                    const canRemove = isSelf || household.role === 'admin';
                    const isSoleAdminWithOthers =
                      member.role === 'admin' &&
                      adminCount <= 1 &&
                      members.length > 1;
                    const removeKey = `${household.id}-${member.id}`;
                    const isRemoving = removingKey === removeKey;

                    return (
                      <View key={member.id} style={styles.memberRow}>
                        <View style={styles.avatar}>
                          <Text style={styles.avatarText}>
                            {getInitial(member.name, member.email)}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.memberName}>
                            {member.name}
                            {isSelf ? ' (You)' : ''}
                          </Text>
                          <Text style={styles.memberEmail} numberOfLines={1}>
                            {member.email}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.roleBadge,
                            member.role === 'admin' && styles.adminBadge,
                          ]}
                        >
                          {member.role}
                        </Text>
                        {canRemove && !isSoleAdminWithOthers && (
                          <TouchableOpacity
                            onPress={() =>
                              handleRemoveMemberPress(
                                household,
                                member.id,
                                member.name
                              )
                            }
                            disabled={isRemoving}
                            style={styles.removeBtn}
                          >
                            <Text style={styles.removeBtnText}>
                              {isRemoving ? '...' : isSelf ? 'Leave' : 'Remove'}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}

              <View style={styles.inviteSection}>
                <Text style={styles.sectionHeading}>Invite by Email</Text>
                <View style={styles.inlineRow}>
                  <TextInput
                    style={[styles.input, styles.flexInput]}
                    placeholder="member@gmail.com"
                    placeholderTextColor="#94a3b8"
                    value={inviteForm.email}
                    onChangeText={(email) =>
                      updateInviteForm(household.id, { email })
                    }
                    autoCapitalize="none"
                    keyboardType="email-address"
                    editable={!isInviting}
                  />
                  <TouchableOpacity
                    style={styles.roleToggle}
                    onPress={() =>
                      updateInviteForm(household.id, {
                        role: inviteForm.role === 'member' ? 'admin' : 'member',
                      })
                    }
                    disabled={isInviting}
                  >
                    <Text style={styles.roleToggleText}>{inviteForm.role}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={() => void handleInviteMember(household.id)}
                    disabled={isInviting}
                  >
                    {isInviting ? (
                      <ActivityIndicator color="#ffffff" size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>Invite</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        })}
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
    gap: 12,
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#0f172a',
  },
  pageSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginBottom: 4,
  },
  errorBanner: {
    backgroundColor: '#fef2f2',
    color: '#dc2626',
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    overflow: 'hidden',
  },
  successBanner: {
    backgroundColor: '#f0fdf4',
    color: '#15803d',
    borderRadius: 10,
    padding: 12,
    fontSize: 13,
    overflow: 'hidden',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 12,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#ffffff',
  },
  flexInput: {
    flex: 1,
  },
  codeInput: {
    letterSpacing: 1.5,
    fontWeight: '600',
  },
  primaryBtn: {
    backgroundColor: '#4f46e5',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontWeight: '600',
    fontSize: 13,
  },
  secondaryBtn: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallSecondaryBtn: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  secondaryBtnText: {
    color: '#0f172a',
    fontWeight: '600',
    fontSize: 13,
  },
  householdHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  householdName: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 6,
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  activeBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#15803d',
    backgroundColor: '#dcfce7',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  roleBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    textTransform: 'capitalize',
    overflow: 'hidden',
  },
  adminBadge: {
    color: '#4338ca',
    backgroundColor: '#e0e7ff',
  },
  metaText: {
    fontSize: 12,
    color: '#64748b',
  },
  codeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  codeBoxLabel: {
    fontSize: 12,
    color: '#64748b',
  },
  codeBoxValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
    letterSpacing: 1.5,
  },
  shareHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4f46e5',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  settingTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  settingDesc: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  pendingSection: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 12,
    gap: 8,
  },
  membersSection: {
    gap: 8,
  },
  inviteSection: {
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    paddingTop: 12,
    gap: 8,
  },
  sectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#e0e7ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4338ca',
  },
  memberName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  memberEmail: {
    fontSize: 12,
    color: '#64748b',
  },
  actionPair: {
    flexDirection: 'row',
    gap: 6,
  },
  approveBtn: {
    backgroundColor: '#4f46e5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  approveBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  rejectBtn: {
    backgroundColor: '#fef2f2',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  rejectBtnText: {
    color: '#dc2626',
    fontSize: 12,
    fontWeight: '600',
  },
  removeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  removeBtnText: {
    color: '#dc2626',
    fontSize: 12,
    fontWeight: '600',
  },
  roleToggle: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    backgroundColor: '#f8fafc',
  },
  roleToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0f172a',
    textTransform: 'capitalize',
  },
});
