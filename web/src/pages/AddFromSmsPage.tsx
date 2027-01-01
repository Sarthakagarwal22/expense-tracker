import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Pencil, ShieldAlert, ShieldCheck } from 'lucide-react';
import { ExpenseFormModal } from '../components/ExpenseFormModal';
import { expensesApi } from '../services/api';
import { parseBankNotification } from '../services/notificationParser';
import type { Category, Expense, ExpensePayload, Household, ParsedBankExpense, User } from '../types';

export const PENDING_SMS_STORAGE_KEY = 'expense_tracker_pending_sms';
const HANDLED_REF_IDS_KEY = 'expense_tracker_handled_sms_refs';

export interface AddFromSmsPageProps {
  user: User;
  household: Household | null;
  categories: Category[];
  onRefreshCategories: () => Promise<void>;
}

interface RawSmsPayload {
  sender: string | null;
  text: string;
}

function readSmsFromLocationOrStorage(): RawSmsPayload | null {
  const hashRaw = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const hashParams = new URLSearchParams(hashRaw);
  const queryParams = new URLSearchParams(window.location.search);

  const rawText = hashParams.get('text') ?? queryParams.get('text');
  const rawSender = hashParams.get('sender') ?? queryParams.get('sender');

  if (rawText !== null && rawText.trim() !== '') {
    // Immediately strip SMS content from the URL bar
    window.history.replaceState({}, '', '/add-from-sms');
    return { sender: rawSender?.trim() || null, text: rawText };
  }

  try {
    const saved = sessionStorage.getItem(PENDING_SMS_STORAGE_KEY);
    if (saved) {
      sessionStorage.removeItem(PENDING_SMS_STORAGE_KEY);
      const parsed = JSON.parse(saved) as Partial<RawSmsPayload>;
      if (parsed.text && parsed.text.trim()) {
        return { sender: parsed.sender ?? null, text: parsed.text };
      }
    }
  } catch {
    // Ignore storage read errors
  }

  return null;
}

function loadHandledRefs(): Set<string> {
  try {
    const raw = sessionStorage.getItem(HANDLED_REF_IDS_KEY);
    if (!raw) return new Set();
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) ? new Set(list.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markRefHandled(refId: string): void {
  try {
    const refs = loadHandledRefs();
    refs.add(refId);
    sessionStorage.setItem(HANDLED_REF_IDS_KEY, JSON.stringify(Array.from(refs).slice(-50)));
  } catch {
    // Ignore storage write errors
  }
}

async function notifyLocalSaved(expense: Expense, categoryName?: string | null): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }
  const title = 'Expense Auto-Added';
  const body = `₹${Number(expense.amount).toFixed(2)} · ${expense.description}${
    categoryName ? ` (${categoryName})` : ''
  }`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg && 'showNotification' in reg) {
      await reg.showNotification(title, {
        body,
        data: { url: '/expenses' },
      });
      return;
    }
  } catch {
    // Fall back to window.Notification
  }
  try {
    new Notification(title, { body });
  } catch {
    // Ignore unsupported Notification constructors
  }
}

/**
 * Privacy-first local SMS parser route.
 * Reads `#sender=...&text=...` from the URL hash fragment (which browsers NEVER
 * send to the web server or CDN logs), parses locally with `omoi-sms-parser`,
 * and uploads ONLY the extracted expense fields to the API.
 */
export function AddFromSmsPage({
  user,
  household,
  categories,
  onRefreshCategories,
}: AddFromSmsPageProps) {
  const [rawSms, setRawSms] = useState<RawSmsPayload | null>(() =>
    readSmsFromLocationOrStorage()
  );
  const [savedExpense, setSavedExpense] = useState<Expense | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [duplicateSkipped, setDuplicateSkipped] = useState(false);
  const didAutoSaveRef = useRef(false);

  // Also capture a fresh hash if user navigates here again while already mounted
  useEffect(() => {
    const onHashChange = () => {
      const incoming = readSmsFromLocationOrStorage();
      if (incoming) {
        didAutoSaveRef.current = false;
        setSavedExpense(null);
        setDuplicateSkipped(false);
        setError(null);
        setRawSms(incoming);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const parsed: ParsedBankExpense | null = useMemo(() => {
    if (!rawSms) return null;
    return parseBankNotification(rawSms.text, categories, rawSms.sender);
  }, [rawSms, categories]);

  const saveParsedExpense = useCallback(
    async (item: ParsedBankExpense) => {
      if (!household || !item.amount) return;
      if (item.refId && loadHandledRefs().has(item.refId)) {
        setDuplicateSkipped(true);
        return;
      }

      setError(null);
      setSaving(true);
      try {
        const enableContributors = household.enable_contributors !== false;
        const payload: ExpensePayload = {
          householdId: household.id,
          amount: item.amount,
          description: item.description || 'Bank Expense',
          date: item.date,
          categoryId: item.categoryId,
          ...(enableContributors
            ? { contributors: [{ user_id: user.id, amount: item.amount }] }
            : {}),
        };
        const created = await expensesApi.create(payload);
        if (item.refId) {
          markRefHandled(item.refId);
        }
        setSavedExpense(created);
        void notifyLocalSaved(created, created.category_name ?? item.suggestedCategoryName);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save expense.');
      } finally {
        setSaving(false);
      }
    },
    [household, user.id]
  );

  // Auto-save once categories & household are loaded and parser says canAutoBook
  useEffect(() => {
    if (
      didAutoSaveRef.current ||
      !parsed ||
      (!parsed.isDebit && !parsed.isRefund) ||
      !parsed.amount ||
      !parsed.canAutoBook ||
      !household ||
      categories.length === 0
    ) {
      return;
    }
    didAutoSaveRef.current = true;
    void saveParsedExpense(parsed);
  }, [parsed, household, categories.length, saveParsedExpense]);

  const handleSaveEdited = async (payload: ExpensePayload, existingId?: number) => {
    if (existingId) {
      const updated = await expensesApi.update(existingId, payload);
      setSavedExpense(updated);
    } else {
      const created = await expensesApi.create(payload);
      setSavedExpense(created);
    }
  };

  if (!rawSms || !parsed) {
    return (
      <div className="card empty-state" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h1 className="card-title" style={{ marginBottom: 8 }}>
          No Bank SMS Provided
        </h1>
        <p style={{ margin: '0 0 16px' }}>
          Trigger this page from your iOS Apple Shortcut using a <code>#</code> hash fragment so
          your SMS is parsed strictly in your browser and never sent to any server.
        </p>
        <Link to="/profile" className="btn btn-primary btn-sm">
          Open Automation Setup
        </Link>
      </div>
    );
  }

  return (
    <div className="stack" style={{ maxWidth: 680, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">SMS Expense Import</h1>
          <p className="page-subtitle">
            Parsed 100% locally in your browser — raw SMS text was never sent to any server.
          </p>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      {duplicateSkipped ? (
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldCheck size={20} color="var(--primary)" />
            <h2 className="card-title" style={{ margin: 0 }}>
              Duplicate Transaction Skipped
            </h2>
          </div>
          <p style={{ color: 'var(--text-muted)', marginTop: 8 }}>
            Reference <code>{parsed.refId}</code> was already added in this session.
          </p>
          <Link to="/expenses" className="btn btn-secondary btn-sm">
            View Expenses
          </Link>
        </div>
      ) : savedExpense ? (
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <CheckCircle2 size={22} color="var(--success)" />
            <h2 className="card-title" style={{ margin: 0 }}>
              Expense Auto-Added
            </h2>
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, marginBottom: 4 }}>
            ₹{Number(savedExpense.amount).toFixed(2)}
          </div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{savedExpense.description}</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
            {savedExpense.date?.slice(0, 10)} · {savedExpense.category_name || parsed.suggestedCategoryName}
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setEditModalOpen(true)}
            >
              <Pencil size={15} />
              <span>Edit Expense</span>
            </button>
            <Link to="/expenses" className="btn btn-secondary">
              View All Expenses
            </Link>
          </div>
        </div>
      ) : (!parsed.isDebit && !parsed.isRefund) || !parsed.amount ? (
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <ShieldAlert size={20} color="var(--danger)" />
            <h2 className="card-title" style={{ margin: 0 }}>
              Message Skipped ({parsed.smsKind})
            </h2>
          </div>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 16px' }}>
            {parsed.reason || 'Could not detect a debit or refund transaction in this message.'}
          </p>
          <Link to="/" className="btn btn-secondary btn-sm">
            Back to Dashboard
          </Link>
        </div>
      ) : (
        <div className="card">
          <h2 className="card-title" style={{ marginBottom: 10 }}>
            {saving ? 'Saving...' : parsed.isRefund ? 'Review Detected Refund' : 'Review Detected Expense'}
          </h2>
          <div style={{ fontSize: 24, fontWeight: 700, color: parsed.isRefund ? '#4ade80' : undefined }}>
            {parsed.amount < 0 ? `-₹${Math.abs(parsed.amount).toFixed(2)}` : `₹${parsed.amount.toFixed(2)}`} · {parsed.description}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
            {parsed.date} · {parsed.suggestedCategoryName} · Sender: {parsed.senderTrust}
          </div>
          {!saving && (
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void saveParsedExpense(parsed)}
              >
                Save Expense
              </button>
              <Link to="/" className="btn btn-secondary">
                Ignore
              </Link>
            </div>
          )}
        </div>
      )}

      {household && (
        <ExpenseFormModal
          isOpen={editModalOpen}
          householdId={household.id}
          members={household.members ?? []}
          categories={categories}
          initialExpense={savedExpense}
          currentUserId={user.id}
          enableContributors={household.enable_contributors !== false}
          onClose={() => setEditModalOpen(false)}
          onSave={handleSaveEdited}
          onCategoryCreated={() => void onRefreshCategories()}
        />
      )}
    </div>
  );
}
