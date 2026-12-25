import React, { useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import { authApi } from '../services/api';
import type { Household } from '../types';

export interface HouseholdsPageProps {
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

/** Households management page for creating, switching, and inviting members. */
export function HouseholdsPage({
  households,
  activeHouseholdId,
  currentUserId,
  onSelectHousehold,
  onRefresh,
}: HouseholdsPageProps) {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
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

  const handleCreateHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleJoinHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleCopyInviteCode = async (householdId: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(householdId);
      setTimeout(() => {
        setCopiedId((prev) => (prev === householdId ? null : prev));
      }, 2000);
    } catch {
      setError('Could not copy invite code automatically. Please copy it manually.');
    }
  };

  const handleRemoveMember = async (
    household: Household,
    memberId: number,
    memberName: string
  ) => {
    const isSelf = memberId === currentUserId;
    const message = isSelf
      ? `Leave "${household.name}"? Your past expense history will remain in the household.`
      : `Remove ${memberName} from "${household.name}"? Their past expense history will remain.`;
    if (!window.confirm(message)) {
      return;
    }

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
      setError(getErrorMessage(err, isSelf ? 'Failed to leave household.' : 'Failed to remove member.'));
    } finally {
      setRemovingKey(null);
    }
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

  const handleInviteMember = async (householdId: number, e: React.FormEvent) => {
    e.preventDefault();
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
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Households</h1>
          <p className="page-subtitle">
            Create households, switch your active workspace, and invite members.
          </p>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="success-banner" role="status">
          <CheckCircle2 size={16} />
          <span>{success}</span>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Create New Household</h2>
          </div>
          <form onSubmit={handleCreateHousehold} className="filters-bar" style={{ marginBottom: 0, border: 'none', padding: 0 }}>
            <input
              type="text"
              className="form-input"
              placeholder="Household name (e.g. Family Home)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Household name"
              style={{ flex: 1, minWidth: 180 }}
              disabled={creating}
            />
            <button type="submit" className="btn btn-primary" disabled={creating}>
              <Plus size={16} />
              {creating ? 'Creating...' : 'Create'}
            </button>
          </form>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Join Existing Household</h2>
          </div>
          <form onSubmit={handleJoinHousehold} className="filters-bar" style={{ marginBottom: 0, border: 'none', padding: 0 }}>
            <input
              type="text"
              className="form-input"
              placeholder="Invite code (e.g. A1B2C3D4)"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              aria-label="Household invite code"
              style={{ flex: 1, minWidth: 180, letterSpacing: '0.06em', textTransform: 'uppercase' }}
              disabled={joining}
            />
            <button type="submit" className="btn btn-secondary" disabled={joining}>
              <UserPlus size={16} />
              {joining ? 'Joining...' : 'Join'}
            </button>
          </form>
        </div>
      </div>

      {households.length === 0 ? (
        <div className="card empty-state">
          <Users size={32} style={{ marginBottom: 8, opacity: 0.6 }} />
          <p style={{ margin: 0 }}>No households yet. Create one above to get started.</p>
        </div>
      ) : (
        <div className="stack">
          {households.map((household) => {
            const isActive = household.id === activeHouseholdId;
            const inviteForm = getInviteForm(household.id);
            const isInviting = invitingId === household.id;
            const members = household.members ?? [];
            const pendingRequests = household.pending_requests ?? [];

            return (
              <div key={household.id} className="card">
                <div className="card-header" style={{ flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <h2 className="card-title" style={{ fontSize: 17 }}>
                      {household.name}
                    </h2>
                    {isActive && (
                      <span
                        className="category-badge"
                        style={{
                          backgroundColor: 'var(--success-soft)',
                          borderColor: 'var(--success-border)',
                          color: 'var(--success)',
                        }}
                      >
                        <CheckCircle2 size={13} />
                        Active
                      </span>
                    )}
                    <span className={`role-badge${household.role === 'admin' ? ' admin' : ''}`}>
                      {household.role}
                    </span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 13,
                        color: 'var(--text-muted)',
                      }}
                    >
                      <Users size={14} />
                      {household.member_count} {household.member_count === 1 ? 'member' : 'members'}
                    </span>
                    {household.invite_code && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{
                          fontFamily: 'monospace',
                          letterSpacing: '0.06em',
                          border: '1px solid var(--border-color)',
                          padding: '3px 8px',
                        }}
                        onClick={() => handleCopyInviteCode(household.id, household.invite_code!)}
                        title="Click to copy invite code"
                      >
                        Code: {household.invite_code}
                        {copiedId === household.id ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    )}
                  </div>

                  {!isActive && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onSelectHousehold(household.id)}
                    >
                      Set Active
                    </button>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '12px 14px',
                    marginBottom: 16,
                    borderRadius: 10,
                    background: 'var(--bg-subtle, #f8fafc)',
                    border: '1px solid var(--border-color)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 14, color: 'var(--text-main)' }}>
                      Expense Contributors
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Track and split who contributed to each expense.
                    </div>
                  </div>
                  {household.role === 'admin' ? (
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 13,
                        fontWeight: 500,
                        cursor: updatingSettingsId === household.id ? 'wait' : 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={household.enable_contributors !== false}
                        disabled={updatingSettingsId === household.id}
                        onChange={(e) =>
                          void handleToggleContributors(household, e.target.checked)
                        }
                      />
                      {household.enable_contributors !== false ? 'Enabled' : 'Disabled'}
                    </label>
                  ) : (
                    <span className="role-badge">
                      {household.enable_contributors !== false ? 'Enabled' : 'Disabled'}
                    </span>
                  )}
                </div>

                {household.role === 'admin' && pendingRequests.length > 0 && (
                  <div
                    style={{
                      marginBottom: 16,
                      padding: 12,
                      borderRadius: 10,
                      background: 'var(--bg-subtle, #f8fafc)',
                      border: '1px solid var(--border-color)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 13,
                        fontWeight: 600,
                        marginBottom: 8,
                        color: 'var(--text-main)',
                      }}
                    >
                      <Clock size={14} />
                      Pending Join Requests ({pendingRequests.length})
                    </div>
                    {pendingRequests.map((req) => {
                      const isReviewing = reviewingRequestId === req.id;
                      return (
                        <div key={req.id} className="member-row">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            {req.picture ? (
                              <img
                                src={req.picture}
                                alt={req.name || req.email || 'Requester'}
                                className="avatar"
                              />
                            ) : (
                              <span className="avatar" aria-hidden="true">
                                {getInitial(req.name, req.email)}
                              </span>
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 500, color: 'var(--text-main)' }}>
                                {req.name || 'User'}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {req.email}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                void handleReviewRequest(household.id, req.id, 'approve', req.name)
                              }
                              disabled={isReviewing}
                            >
                              <Check size={14} />
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() =>
                                void handleReviewRequest(household.id, req.id, 'reject', req.name)
                              }
                              disabled={isReviewing}
                            >
                              <X size={14} />
                              Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {members.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    {members.map((member) => {
                      const isSelf = member.id === currentUserId;
                      const canRemove =
                        isSelf || household.role === 'admin';
                      const adminCount = members.filter((m) => m.role === 'admin').length;
                      const isSoleAdminWithOthers =
                        member.role === 'admin' && adminCount <= 1 && members.length > 1;
                      const removeKey = `${household.id}-${member.id}`;
                      const isRemoving = removingKey === removeKey;

                      return (
                        <div key={member.id} className="member-row">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            {member.picture ? (
                              <img
                                src={member.picture}
                                alt={member.name}
                                className="avatar"
                              />
                            ) : (
                              <span className="avatar" aria-hidden="true">
                                {getInitial(member.name, member.email)}
                              </span>
                            )}
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 500, color: 'var(--text-main)' }}>
                                {member.name}
                                {isSelf && (
                                  <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 6 }}>
                                    (You)
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                {member.email}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className={`role-badge${member.role === 'admin' ? ' admin' : ''}`}>
                              {member.role}
                            </span>
                            {canRemove && !isSoleAdminWithOthers && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ color: 'var(--danger, #dc2626)' }}
                                onClick={() =>
                                  void handleRemoveMember(household, member.id, member.name)
                                }
                                disabled={isRemoving}
                                title={isSelf ? 'Leave household' : `Remove ${member.name}`}
                              >
                                <Trash2 size={14} />
                                {isRemoving ? '...' : isSelf ? 'Leave' : 'Remove'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={(e) => handleInviteMember(household.id, e)}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 10,
                    paddingTop: 14,
                    borderTop: '1px solid var(--border-color)',
                  }}
                >
                  <input
                    type="email"
                    className="form-input"
                    placeholder="Invite member by email"
                    value={inviteForm.email}
                    onChange={(e) => updateInviteForm(household.id, { email: e.target.value })}
                    aria-label={`Invite member email for ${household.name}`}
                    style={{ flex: 1, minWidth: 200 }}
                    disabled={isInviting}
                  />
                  <select
                    className="form-select"
                    value={inviteForm.role}
                    onChange={(e) =>
                      updateInviteForm(household.id, {
                        role: e.target.value as 'member' | 'admin',
                      })
                    }
                    aria-label={`Invite member role for ${household.name}`}
                    style={{ width: 'auto', minWidth: 120 }}
                    disabled={isInviting}
                  >
                    <option value="member">Member</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={isInviting}>
                    <UserPlus size={15} />
                    {isInviting ? 'Inviting...' : 'Invite'}
                  </button>
                </form>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
