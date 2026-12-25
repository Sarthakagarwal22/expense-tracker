import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Home, LogOut, Plus, RefreshCw, UserPlus, X } from 'lucide-react';
import { authApi } from '../services/api';
import type { Household, JoinRequest, User } from '../types';

export interface HouseholdOnboardingPageProps {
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

/** Onboarding screen asking users without a household whether to create one or request to join one. */
export function HouseholdOnboardingPage({
  user,
  onHouseholdReady,
  onLogout,
}: HouseholdOnboardingPageProps) {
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
        // Ignore transient request list failures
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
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
          : `Join request sent to "${request.household_name ?? 'the household'}". An admin needs to approve it before you can enter.`
      );
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to submit join request.'));
    } finally {
      setSubmitting(false);
    }
  };

  const pendingRequests = requests.filter((r) => r.status === 'pending');
  const rejectedRequests = requests.filter((r) => r.status === 'rejected');

  return (
    <div className="login-page">
      <div className="login-card" style={{ maxWidth: 480 }}>
        <div className="login-logo" aria-hidden="true">
          <Home size={28} />
        </div>
        <h1 style={{ margin: '0 0 8px', fontSize: 22 }}>
          Welcome, {firstName}!
        </h1>
        <p style={{ margin: '0 0 20px', color: 'var(--text-muted)', fontSize: 14 }}>
          {mode === 'choose'
            ? 'To start tracking shared expenses, create a new household or request to join an existing one.'
            : mode === 'create'
              ? 'Give your household a name. You can invite others after creating it.'
              : 'Enter the invite code shared by your household. An admin must approve your request.'}
        </p>

        {error && (
          <div className="error-banner" role="alert" style={{ marginBottom: 16 }}>
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="success-banner" role="status" style={{ marginBottom: 16 }}>
            <span>{info}</span>
          </div>
        )}

        {pendingRequests.length > 0 && (
          <div
            style={{
              textAlign: 'left',
              background: 'var(--bg-subtle, #f8fafc)',
              border: '1px solid var(--border-color)',
              borderRadius: 10,
              padding: 12,
              marginBottom: 18,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                <Clock size={14} />
                Pending Approval
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void handleRefreshStatus()}
                disabled={refreshing}
              >
                <RefreshCw size={13} />
                {refreshing ? 'Checking...' : 'Check Status'}
              </button>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              {pendingRequests.map((req) => (
                <div
                  key={req.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 13,
                  }}
                >
                  <div>
                    <strong>{req.household_name || `Household #${req.household_id}`}</strong>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Waiting for admin approval
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleCancelRequest(req.id)}
                    disabled={cancellingId === req.id}
                    title="Cancel request"
                  >
                    <X size={14} />
                    {cancellingId === req.id ? 'Cancelling...' : 'Cancel'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {rejectedRequests.length > 0 && pendingRequests.length === 0 && (
          <div
            style={{
              textAlign: 'left',
              fontSize: 12,
              color: 'var(--danger, #dc2626)',
              marginBottom: 14,
            }}
          >
            Your previous request to join{' '}
            <strong>{rejectedRequests[0].household_name || 'a household'}</strong> was declined.
          </div>
        )}

        {mode === 'choose' && (
          <div className="stack" style={{ gap: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', justifyContent: 'center', padding: '12px 16px' }}
              onClick={() => {
                setError(null);
                setInfo(null);
                setMode('create');
              }}
            >
              <Plus size={18} />
              Create a Household
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: '100%', justifyContent: 'center', padding: '12px 16px' }}
              onClick={() => {
                setError(null);
                setInfo(null);
                setMode('join');
              }}
            >
              <UserPlus size={18} />
              Request to Join a Household
            </button>
          </div>
        )}

        {mode === 'create' && (
          <form onSubmit={handleCreate} className="stack" style={{ gap: 14, textAlign: 'left' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="onboarding-household-name" className="form-label">
                Household Name
              </label>
              <input
                id="onboarding-household-name"
                type="text"
                className="form-input"
                placeholder="e.g. Home, Flat 402, Family"
                value={householdName}
                onChange={(e) => setHouseholdName(e.target.value)}
                disabled={submitting}
                autoFocus
              />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setError(null);
                  setMode('choose');
                }}
                disabled={submitting}
              >
                Back
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 1, justifyContent: 'center' }}
                disabled={submitting}
              >
                {submitting ? 'Creating...' : 'Create Household'}
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <form onSubmit={handleJoin} className="stack" style={{ gap: 14, textAlign: 'left' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="onboarding-invite-code" className="form-label">
                Invite Code
              </label>
              <input
                id="onboarding-invite-code"
                type="text"
                className="form-input"
                placeholder="e.g. A1B2C3D4"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                style={{ letterSpacing: '0.08em', textTransform: 'uppercase' }}
                disabled={submitting}
                autoFocus
              />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setError(null);
                  setMode('choose');
                }}
                disabled={submitting}
              >
                Back
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 1, justifyContent: 'center' }}
                disabled={submitting}
              >
                {submitting ? 'Sending Request...' : 'Send Join Request'}
              </button>
            </div>
          </form>
        )}

        <div
          style={{
            marginTop: 24,
            paddingTop: 16,
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 13,
            color: 'var(--text-muted)',
          }}
        >
          <span>Signed in as {user.email}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onLogout}
          >
            <LogOut size={14} />
            Log out
          </button>
        </div>
      </div>
    </div>
  );
}
