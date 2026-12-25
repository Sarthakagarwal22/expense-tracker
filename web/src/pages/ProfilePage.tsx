import { useState } from 'react';
import {
  Check,
  Copy,
  LogOut,
  Mail,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Zap,
} from 'lucide-react';
import type { Household, User } from '../types';

export interface ProfilePageProps {
  user: User;
  household: Household | null;
  onLogout: () => void;
}

const IOS_DEEP_LINK_TEMPLATE = 'expensetracker://add-from-sms?sender=&text=';

/** User profile page with account info, logout action, and bank automation setup guide. */
export function ProfilePage({ user, household, onLogout }: ProfilePageProps) {
  const [showAutomation, setShowAutomation] = useState(false);
  const [platform, setPlatform] = useState<'ios' | 'android'>('ios');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notifStatus, setNotifStatus] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  const webHashTemplate = `${window.location.origin}/add-from-sms#sender=&text=`;

  const handleEnableNotifications = async () => {
    if (!('Notification' in window)) {
      return;
    }
    const result = await Notification.requestPermission();
    setNotifStatus(result);
  };

  const userInitial = (
    user.name?.trim()[0] ||
    user.email?.trim()[0] ||
    '?'
  ).toUpperCase();

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures in restricted browser contexts
    }
  };

  return (
    <div className="stack" style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Profile</h1>
          <p className="page-subtitle">
            Manage your account and configure local bank alert automation.
          </p>
        </div>
      </div>

      <section className="card">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          {user.picture ? (
            <img
              src={user.picture}
              alt={user.name}
              className="avatar"
              style={{ width: 64, height: 64, fontSize: 24 }}
              referrerPolicy="no-referrer"
            />
          ) : (
            <span
              className="avatar"
              style={{ width: 64, height: 64, fontSize: 24 }}
              aria-hidden="true"
            >
              {userInitial}
            </span>
          )}

          <div style={{ flex: 1, minWidth: 220 }}>
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
              {user.name}
            </h2>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                marginTop: 4,
                color: 'var(--text-muted)',
                fontSize: 14,
              }}
            >
              <Mail size={14} aria-hidden="true" />
              <span>{user.email}</span>
            </div>
            {household && (
              <div style={{ marginTop: 10 }}>
                <span className="category-badge">
                  <Users size={12} aria-hidden="true" />
                  <span>{household.name}</span>
                </span>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowAutomation((prev) => !prev)}
            >
              <Zap size={16} aria-hidden="true" />
              <span>{showAutomation ? 'Hide Automation' : 'Add Automation'}</span>
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={onLogout}
            >
              <LogOut size={16} aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </section>

      {showAutomation && (
        <section className="card">
          <div className="card-header" style={{ flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="var(--primary)" aria-hidden="true" />
              <h2 className="card-title">Bank Alert Automation</h2>
            </div>

            <div className="toggle-group" role="tablist" aria-label="Mobile platform">
              <button
                type="button"
                role="tab"
                aria-selected={platform === 'ios'}
                className={platform === 'ios' ? 'toggle-btn active' : 'toggle-btn'}
                onClick={() => setPlatform('ios')}
              >
                iOS (Shortcuts)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={platform === 'android'}
                className={platform === 'android' ? 'toggle-btn active' : 'toggle-btn'}
                onClick={() => setPlatform('android')}
              >
                Android (Listener)
              </button>
            </div>
          </div>

          <div className="success-banner">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>
              <strong>100% On-Device Privacy:</strong> Bank SMS and notification text
              is parsed and categorized locally on your phone before you review and
              save the expense. Raw messages are never uploaded to the server.
            </span>
          </div>

          {platform === 'ios' ? (
            <div className="stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 14 }}>
                Use <strong>Apple Shortcuts Automations</strong> to intercept incoming
                bank debit SMS messages and open the mobile app pre-filled via URL
                scheme.
              </p>

              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>
                <li>
                  Open the <strong>Shortcuts</strong> app on your iPhone and go to{' '}
                  <strong>Automation → +</strong>.
                </li>
                <li>
                  Choose <strong>Message</strong>, set Message Contains to{' '}
                  <code>debited</code> (or <code>spent</code> / <code>INR</code>), and
                  select <strong>Run Immediately</strong>.
                </li>
                <li>
                  Add action <strong>URL Encode</strong> on{' '}
                  <strong>Shortcut Input</strong> (the SMS text).
                </li>
                <li>
                  Add action <strong>Open URLs</strong> with the template below followed
                  by the encoded text variable:
                </li>
              </ol>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--primary)', marginBottom: 4 }}>
                    WEB APP URL (RECOMMENDED — NEVER EXPIRES, # NEVER SENT TO SERVER)
                  </div>
                  <code style={{ fontSize: 13, wordBreak: 'break-all' }}>
                    {webHashTemplate}
                  </code>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy('web-hash-url', webHashTemplate)}
                >
                  {copiedKey === 'web-hash-url' ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 4 }}>
                    NATIVE APP URL SCHEME
                  </div>
                  <code style={{ fontSize: 13, wordBreak: 'break-all' }}>
                    {IOS_DEEP_LINK_TEMPLATE}
                  </code>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopy('ios-url', IOS_DEEP_LINK_TEMPLATE)}
                >
                  {copiedKey === 'ios-url' ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {notifStatus !== 'unsupported' && notifStatus !== 'granted' && (
                <div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleEnableNotifications()}
                  >
                    Enable Browser Notifications
                  </button>
                </div>
              )}

              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
                <Smartphone
                  size={13}
                  style={{ verticalAlign: 'middle', marginRight: 4 }}
                  aria-hidden="true"
                />
                Tip: In the mobile app under <strong>Profile → Add Automation</strong>,
                you can also copy the live Expo Go URL and test parsing with sample
                Indian bank SMS messages.
              </p>
            </div>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 14 }}>
                On Android, the app includes a native{' '}
                <code>BankNotificationListenerService</code> template and Expo config
                plugin to read incoming bank, UPI, SMS, and Gmail notifications locally.
              </p>

              <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>
                <li>
                  Add <code>./plugins/withBankNotificationListener</code> to{' '}
                  <code>plugins</code> in <code>mobile/app.json</code>.
                </li>
                <li>
                  Build a development or EAS native app (Expo Go cannot load custom
                  Kotlin services):{' '}
                  <code>npx expo prebuild && npx expo run:android</code>.
                </li>
                <li>
                  Enable <strong>Settings → Notifications → Notification Access →
                  Expense Tracker</strong>.
                </li>
                <li>
                  Incoming debit alerts are filtered locally (ignoring OTP, promo, and
                  credit messages) and routed to <strong>Add Expense</strong> pre-filled
                  for review.
                </li>
              </ol>

              <div className="error-banner" style={{ marginBottom: 0 }}>
                <span>
                  <strong>Google Play Note:</strong> Publishing publicly with{' '}
                  <code>BIND_NOTIFICATION_LISTENER_SERVICE</code> requires a prominent
                  in-app disclosure and permission justification during Play Store
                  review.
                </span>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
