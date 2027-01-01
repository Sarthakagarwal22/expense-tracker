import React, { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebPullToRefresh } from '../components/WebPullToRefresh';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { categoriesApi, expensesApi, queueOfflineExpense } from '../services/api';
import { filterCategoriesWithAliases } from '../../../shared/sms-parser/categoryAliases';
import { showAlert } from '../services/dialog';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import {
  formatExpenseNotification,
  notifyExpenseUpdate,
} from '../services/notifications';
import type {
  Category,
  Expense,
  ExpensePayload,
  ExpensePrefill,
  Household,
  HouseholdMember,
} from '../types';

export interface AddExpenseScreenProps {
  household: Household;
  categories: Category[];
  currentUserId: number;
  initialExpense?: Expense;
  prefill?: ExpensePrefill;
  onSaved: () => void;
  onEnsureCategoriesLoaded?: () => Promise<void>;
  onEnsureMembersLoaded?: () => Promise<void>;
  onCategoryCreated?: (category: Category) => void;
}

interface SplitEntry {
  selected: boolean;
  amount: string;
}

interface CategorySplitRow {
  key: string;
  categoryId: number | null;
  amount: string;
  description: string;
}

/**
 * Proportionally scales base contributors to match a split expense's exact amount
 * using integer-cent math so the sum always equals `splitAmount` to the paisa.
 */
function scaleContributorsForSplit(
  baseContributors: { user_id: number; amount: number }[],
  totalAmount: number,
  splitAmount: number
): { user_id: number; amount: number }[] {
  const splitCents = Math.round(splitAmount * 100);
  const totalCents = Math.round(totalAmount * 100);
  if (baseContributors.length === 0 || totalCents <= 0 || splitCents <= 0) {
    return [];
  }
  if (baseContributors.length === 1) {
    return [{ user_id: baseContributors[0].user_id, amount: splitCents / 100 }];
  }

  let allocatedCents = 0;
  return baseContributors.map((contrib, idx) => {
    const isLast = idx === baseContributors.length - 1;
    const shareCents = isLast
      ? Math.max(1, splitCents - allocatedCents)
      : Math.max(
          1,
          Math.round((Math.round(contrib.amount * 100) / totalCents) * splitCents)
        );
    allocatedCents += shareCents;
    return { user_id: contrib.user_id, amount: shareCents / 100 };
  });
}

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeDateInput(value?: string): string {
  if (!value) {
    return getTodayDateString();
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  return match ? match[1] : getTodayDateString();
}

function formatDateToIso(dateObj: Date): string {
  const year = dateObj.getFullYear();
  const month = String(dateObj.getMonth() + 1).padStart(2, '0');
  const day = String(dateObj.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseIsoDateToLocal(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return new Date();
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function formatDisplayDate(value: string): string {
  const parsed = parseIsoDateToLocal(value);
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function isValidDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

function isNetworkError(error: unknown): boolean {
  if (axios.isAxiosError(error)) {
    return !error.response;
  }
  if (typeof error === 'object' && error !== null) {
    const maybeErr = error as { response?: unknown; message?: unknown };
    if (maybeErr.response) {
      return false;
    }
    if (typeof maybeErr.message === 'string') {
      const msg = maybeErr.message.toLowerCase();
      return (
        msg.includes('network') ||
        msg.includes('timeout') ||
        msg.includes('econnrefused')
      );
    }
  }
  return false;
}

function extractErrorMessage(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: string; message?: string }
      | undefined;
    if (data?.error) {
      return data.error;
    }
    if (data?.message) {
      return data.message;
    }
    if (error.message) {
      return error.message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Failed to save expense. Please try again.';
}

function buildInitialSplits(
  members: HouseholdMember[],
  currentUserId: number,
  initialExpense?: Expense
): Record<number, SplitEntry> {
  const splits: Record<number, SplitEntry> = {};

  if (initialExpense?.contributors && initialExpense.contributors.length > 0) {
    const contributorMap = new Map<number, number>();
    for (const contributor of initialExpense.contributors) {
      contributorMap.set(contributor.user_id, Number(contributor.amount));
    }

    for (const member of members) {
      const existingAmount = contributorMap.get(member.id);
      splits[member.id] = {
        selected: existingAmount !== undefined,
        amount:
          existingAmount !== undefined && Number.isFinite(existingAmount)
            ? Math.abs(existingAmount).toFixed(2)
            : '',
      };
    }
    return splits;
  }

  const defaultId = members.some((m) => m.id === currentUserId)
    ? currentUserId
    : members[0]?.id;

  for (const member of members) {
    splits[member.id] = {
      selected: member.id === defaultId,
      amount: '',
    };
  }

  return splits;
}

export const AddExpenseScreen: React.FC<AddExpenseScreenProps> = ({
  household,
  categories,
  currentUserId,
  initialExpense,
  prefill,
  onSaved,
  onEnsureCategoriesLoaded,
  onEnsureMembersLoaded,
  onCategoryCreated,
}) => {
  const isEditing = Boolean(initialExpense);
  const enableContributors = household.enable_contributors !== false;

  const members = useMemo<HouseholdMember[]>(() => {
    const baseMembers: HouseholdMember[] =
      household.members && household.members.length > 0
        ? [...household.members]
        : [
            {
              id: currentUserId,
              name: 'You',
              email: '',
              picture: null,
              role: household.role ?? 'member',
              joined_at: household.created_at ?? '',
            },
          ];

    if (initialExpense?.contributors) {
      for (const contributor of initialExpense.contributors) {
        if (!baseMembers.some((m) => m.id === contributor.user_id)) {
          baseMembers.push({
            id: contributor.user_id,
            name:
              contributor.name ||
              contributor.email ||
              `User #${contributor.user_id}`,
            email: contributor.email || '',
            picture: contributor.picture ?? null,
            role: 'member',
            joined_at: '',
          });
        }
      }
    }

    return baseMembers;
  }, [household, currentUserId, initialExpense]);

  const [isRefund, setIsRefund] = useState<boolean>(() => {
    if (initialExpense) {
      return Number(initialExpense.amount) < 0;
    }
    if (prefill?.amount !== undefined && Number.isFinite(prefill.amount)) {
      return prefill.amount < 0;
    }
    return false;
  });
  const [description, setDescription] = useState<string>(
    initialExpense?.description ?? prefill?.description ?? ''
  );
  const [amount, setAmount] = useState<string>(
    initialExpense
      ? String(Math.abs(Number(initialExpense.amount)))
      : prefill?.amount !== undefined && Number.isFinite(prefill.amount)
      ? String(Math.abs(prefill.amount))
      : ''
  );
  const [date, setDate] = useState<string>(
    normalizeDateInput(initialExpense?.date ?? prefill?.date)
  );
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(
    initialExpense?.category_id ?? prefill?.categoryId ?? null
  );
  const [splits, setSplits] = useState<Record<number, SplitEntry>>(() =>
    buildInitialSplits(members, currentUserId, initialExpense)
  );
  const [hasCustomSplits, setHasCustomSplits] = useState<boolean>(
    Boolean(initialExpense?.contributors?.length)
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [loadingCategories, setLoadingCategories] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const keyboardHeight = useKeyboardHeight();
  const scrollViewRef = useRef<{
    scrollTo: (options: { y: number; animated?: boolean }) => void;
  } | null>(null);

  const scrollSplitRowIntoView = (rowIndex: number) => {
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({
        y: Math.max(0, 120 + rowIndex * 90),
        animated: true,
      });
    }, 180);
  };
  const [categoryPickerOpen, setCategoryPickerOpen] = useState<boolean>(false);
  const [categorySearch, setCategorySearch] = useState<string>('');
  const [localCategories, setLocalCategories] = useState<Category[]>(categories);
  const [showQuickCreate, setShowQuickCreate] = useState<boolean>(false);
  const [newCatName, setNewCatName] = useState<string>('');
  const [newCatBudget, setNewCatBudget] = useState<string>('');
  const [newCatColor, setNewCatColor] = useState<string>('#6366f1');
  const [newCatIcon, setNewCatIcon] = useState<string>('📦');
  const [creatingCat, setCreatingCat] = useState<boolean>(false);
  const [datePickerOpen, setDatePickerOpen] = useState<boolean>(false);
  const [categorySplitMode, setCategorySplitMode] = useState<boolean>(false);
  const [activeSplitIndex, setActiveSplitIndex] = useState<number | null>(null);
  const [categorySplits, setCategorySplits] = useState<CategorySplitRow[]>([
    { key: 'split-1', categoryId: null, amount: '', description: '' },
    { key: 'split-2', categoryId: null, amount: '', description: '' },
  ]);

  const handleToggleCategorySplitMode = () => {
    if (!categorySplitMode) {
      setCategorySplits([
        {
          key: `split-${Date.now()}-1`,
          categoryId: selectedCategoryId,
          amount: amount.trim(),
          description: '',
        },
        {
          key: `split-${Date.now()}-2`,
          categoryId: null,
          amount: '',
          description: '',
        },
      ]);
      setCategorySplitMode(true);
    } else {
      setSelectedCategoryId(categorySplits[0]?.categoryId ?? null);
      setCategorySplitMode(false);
    }
    setErrorMessage(null);
  };

  const handleFillRemainder = () => {
    const total = Number(amount);
    if (!Number.isFinite(total) || total <= 0) {
      return;
    }
    const emptyIdx = categorySplits.findIndex((r) => !r.amount.trim());
    if (emptyIdx === -1) {
      return;
    }
    const used = categorySplits.reduce((sum, r, i) => {
      if (i === emptyIdx) return sum;
      const val = Number(r.amount);
      return sum + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
    const rem = Math.max(0, total - used);
    setCategorySplits((prev) =>
      prev.map((row, idx) =>
        idx === emptyIdx
          ? { ...row, amount: rem > 0 ? rem.toFixed(2) : '' }
          : row
      )
    );
    setErrorMessage(null);
  };

  const categorySplitSum = useMemo(() => {
    return categorySplits.reduce((sum, row) => {
      const val = Number(row.amount);
      return sum + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [categorySplits]);

  useEffect(() => {
    setLocalCategories(categories);
  }, [categories]);

  const handleQuickCreateCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      showAlert('Validation Error', 'Enter a category name.');
      return;
    }
    let parsedBudget: number | null = null;
    if (newCatBudget.trim()) {
      const b = Number(newCatBudget);
      if (!Number.isFinite(b) || b <= 0) {
        showAlert('Invalid Budget', 'Budget must be a positive number.');
        return;
      }
      parsedBudget = Math.round(b * 100) / 100;
    }
    setCreatingCat(true);
    try {
      const created = await categoriesApi.create({
        householdId: household.id,
        name: trimmed,
        color: newCatColor,
        icon: newCatIcon.trim() || '📦',
        budget: parsedBudget,
      });
      setLocalCategories((prev) => [...prev, created]);
      if (activeSplitIndex !== null) {
        setCategorySplits((prev) =>
          prev.map((row, idx) =>
            idx === activeSplitIndex ? { ...row, categoryId: created.id } : row
          )
        );
      } else {
        setSelectedCategoryId(created.id);
      }
      setActiveSplitIndex(null);
      setShowQuickCreate(false);
      setNewCatName('');
      setNewCatBudget('');
      setNewCatIcon('📦');
      setCategoryPickerOpen(false);
      onCategoryCreated?.(created);
    } catch (err) {
      showAlert('Error', extractErrorMessage(err));
    } finally {
      setCreatingCat(false);
    }
  };

  const selectedDateObject = useMemo(() => parseIsoDateToLocal(date), [date]);

  const handleDateChange = (
    event: DateTimePickerEvent,
    pickedDate?: Date
  ) => {
    if (Platform.OS === 'android') {
      setDatePickerOpen(false);
    }
    if (event.type === 'dismissed' || !pickedDate) {
      return;
    }
    setDate(formatDateToIso(pickedDate));
    setErrorMessage(null);
  };

  const selectedCategory = useMemo(
    () => localCategories.find((c) => c.id === selectedCategoryId) ?? null,
    [localCategories, selectedCategoryId]
  );

  const filteredCategories = useMemo(() => {
    return filterCategoriesWithAliases(localCategories, categorySearch);
  }, [localCategories, categorySearch]);

  useEffect(() => {
    if (categories.length === 0 && onEnsureCategoriesLoaded) {
      setLoadingCategories(true);
      void onEnsureCategoriesLoaded().finally(() => setLoadingCategories(false));
    }
    if (onEnsureMembersLoaded) {
      void onEnsureMembersLoaded();
    }
    // Run on mount / household change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [household.id]);

  useEffect(() => {
    setSplits((prev) => {
      const next: Record<number, SplitEntry> = { ...prev };
      let changed = false;
      for (const member of members) {
        if (!next[member.id]) {
          next[member.id] = {
            selected: member.id === currentUserId,
            amount: '',
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [members, currentUserId]);

  const handleAmountChange = (value: string) => {
    setAmount(value);
    setErrorMessage(null);

    if (!hasCustomSplits) {
      const selectedIds = members
        .filter((m) => splits[m.id]?.selected)
        .map((m) => m.id);
      if (selectedIds.length === 1) {
        const singleId = selectedIds[0];
        setSplits((prev) => ({
          ...prev,
          [singleId]: {
            ...prev[singleId],
            amount: value,
          },
        }));
      }
    }
  };

  const handleToggleMember = (memberId: number) => {
    setErrorMessage(null);
    setSplits((prev) => {
      const current = prev[memberId] ?? { selected: false, amount: '' };
      return {
        ...prev,
        [memberId]: {
          selected: !current.selected,
          amount: !current.selected ? current.amount : '',
        },
      };
    });
  };

  const handleMemberAmountChange = (memberId: number, value: string) => {
    setErrorMessage(null);
    setHasCustomSplits(true);
    setSplits((prev) => ({
      ...prev,
      [memberId]: {
        selected: true,
        amount: value,
      },
    }));
  };

  const handleSplitEqually = () => {
    setErrorMessage(null);
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage('Enter a valid positive total amount before splitting.');
      return;
    }

    const currentlySelected = members
      .filter((m) => splits[m.id]?.selected)
      .map((m) => m.id);
    const targetIds =
      currentlySelected.length > 0
        ? currentlySelected
        : members.map((m) => m.id);

    if (targetIds.length === 0) {
      return;
    }

    const totalCents = Math.round(parsedAmount * 100);
    const count = targetIds.length;
    const baseCents = Math.floor(totalCents / count);
    const remainder = totalCents - baseCents * count;

    const targetSet = new Set(targetIds);
    const updated: Record<number, SplitEntry> = {};
    let targetIndex = 0;

    for (const member of members) {
      if (targetSet.has(member.id)) {
        const shareCents = baseCents + (targetIndex < remainder ? 1 : 0);
        targetIndex += 1;
        updated[member.id] = {
          selected: true,
          amount: (shareCents / 100).toFixed(2),
        };
      } else {
        updated[member.id] = {
          selected: false,
          amount: '',
        };
      }
    }

    setHasCustomSplits(true);
    setSplits(updated);
  };

  const selectedCount = members.filter((m) => splits[m.id]?.selected).length;
  const allocatedTotal = members.reduce((sum, member) => {
    const entry = splits[member.id];
    if (!entry?.selected) {
      return sum;
    }
    const parsed = Number(entry.amount);
    return Number.isFinite(parsed) && parsed > 0 ? sum + parsed : sum;
  }, 0);

  const handleSubmit = async () => {
    if (submitting) {
      return;
    }

    const trimmedDescription = description.trim();
    if (!trimmedDescription) {
      setErrorMessage('Description is required.');
      return;
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage('Amount must be a positive number.');
      return;
    }

    const trimmedDate = date.trim();
    if (!isValidDateString(trimmedDate)) {
      setErrorMessage('Date must be a valid date in YYYY-MM-DD format.');
      return;
    }

    const selectedMembers = members.filter((m) => splits[m.id]?.selected);
    const sign = isRefund ? -1 : 1;
    const signedTotal = sign * Number(parsedAmount.toFixed(2));
    const payload: ExpensePayload = {
      householdId: household.id,
      amount: signedTotal,
      description: trimmedDescription,
      date: trimmedDate,
      categoryId: selectedCategoryId,
    };

    if (enableContributors) {
      if (selectedMembers.length === 0) {
        setErrorMessage('Select at least one contributor.');
        return;
      }

      const contributors: { user_id: number; amount: number }[] = [];
      for (const member of selectedMembers) {
        const raw = splits[member.id]?.amount.trim() ?? '';
        if (!raw && selectedMembers.length === 1) {
          contributors.push({
            user_id: member.id,
            amount: signedTotal,
          });
          continue;
        }

        const memberAmount = Number(raw);
        if (!Number.isFinite(memberAmount) || memberAmount <= 0) {
          setErrorMessage(
            `Enter a valid positive contribution for ${member.name || 'selected contributor'}.`
          );
          return;
        }
        contributors.push({
          user_id: member.id,
          amount: sign * Number(memberAmount.toFixed(2)),
        });
      }

      const contributorSum = contributors.reduce(
        (sum, c) => sum + Math.abs(c.amount),
        0
      );
      if (Math.abs(contributorSum - parsedAmount) > 0.01) {
        setErrorMessage(
          `Contributor splits (₹${contributorSum.toFixed(2)}) must equal total amount (₹${parsedAmount.toFixed(2)}).`
        );
        return;
      }

      payload.contributors = contributors;
    }

    setErrorMessage(null);
    setSubmitting(true);

    try {
      if (categorySplitMode) {
        const splitItems: ExpensePayload[] = [];
        for (let i = 0; i < categorySplits.length; i += 1) {
          const row = categorySplits[i];
          const rowAmt = Number(row.amount);
          if (!Number.isFinite(rowAmt) || rowAmt <= 0) {
            setErrorMessage(
              `Enter a valid positive amount for category split #${i + 1}.`
            );
            setSubmitting(false);
            return;
          }
          const roundedAbsAmt = Number(rowAmt.toFixed(2));
          const rowDesc = row.description.trim() || trimmedDescription;
          const itemPayload: ExpensePayload = {
            householdId: household.id,
            amount: sign * roundedAbsAmt,
            description: rowDesc,
            date: trimmedDate,
            categoryId: row.categoryId,
          };
          if (enableContributors && payload.contributors) {
            itemPayload.contributors = scaleContributorsForSplit(
              payload.contributors.map((c) => ({
                user_id: c.user_id,
                amount: Math.abs(c.amount),
              })),
              parsedAmount,
              roundedAbsAmt
            ).map((c) => ({ user_id: c.user_id, amount: sign * c.amount }));
          }
          splitItems.push(itemPayload);
        }

        const totalSplitAmount = splitItems.reduce(
          (sum, item) => sum + Math.abs(item.amount ?? 0),
          0
        );
        if (Math.abs(totalSplitAmount - parsedAmount) > 0.01) {
          setErrorMessage(
            `Category split amounts (₹${totalSplitAmount.toFixed(2)}) must equal total amount (₹${parsedAmount.toFixed(2)}).`
          );
          setSubmitting(false);
          return;
        }

        const batchPayload = {
          householdId: household.id,
          date: trimmedDate,
          description: trimmedDescription,
          expenses: splitItems,
        };

        if (isEditing && initialExpense) {
          await expensesApi.splitUpdate(initialExpense.id, batchPayload);
        } else {
          await expensesApi.createBatch(batchPayload);
        }
      } else if (isEditing && initialExpense) {
        await expensesApi.update(initialExpense.id, payload);
      } else {
        await expensesApi.create(payload);
      }

      const notification = formatExpenseNotification(
        trimmedDescription,
        signedTotal
      );
      notifyExpenseUpdate(notification.title, notification.message);
      onSaved();
    } catch (error) {
      if (!isEditing && isNetworkError(error)) {
        await queueOfflineExpense(payload);
        showAlert(
          'Saved Offline',
          'No network connection detected. Your expense has been queued and will sync when you are back online.'
        );
        onSaved();
      } else {
        setErrorMessage(extractErrorMessage(error));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 96 : 0}
      >
        <WebPullToRefresh
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void Promise.all([
              categoriesApi
                .list(household.id)
                .then((fresh) => setLocalCategories(fresh))
                .catch(() => {}),
              onEnsureMembersLoaded ? onEnsureMembersLoaded() : Promise.resolve(),
            ]).finally(() => setRefreshing(false));
          }}
        >
        <ScrollView
          ref={scrollViewRef as unknown as React.Ref<never>}
          style={styles.container}
          contentContainerStyle={[
            styles.contentContainer,
            Platform.OS !== 'ios' &&
              keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void Promise.all([
                  categoriesApi
                    .list(household.id)
                    .then((fresh) => setLocalCategories(fresh))
                    .catch(() => {}),
                  onEnsureMembersLoaded ? onEnsureMembersLoaded() : Promise.resolve(),
                ]).finally(() => setRefreshing(false));
              }}
              tintColor="#818cf8"
              colors={['#4f46e5']}
            />
          }
        >
          <View style={styles.header}>
            <Text style={styles.title}>
              {isEditing
                ? isRefund
                  ? 'Edit Refund'
                  : 'Edit Expense'
                : isRefund
                ? 'Add Refund'
                : 'Add Expense'}
            </Text>
            <Text style={styles.subtitle}>{household.name}</Text>
          </View>

          <View style={styles.typeToggleRow}>
            <TouchableOpacity
              style={[
                styles.typeToggleBtn,
                !isRefund && styles.typeToggleBtnExpenseActive,
              ]}
              onPress={() => setIsRefund(false)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: !isRefund }}
            >
              <Text
                style={[
                  styles.typeToggleText,
                  !isRefund && styles.typeToggleTextActive,
                ]}
              >
                Expense
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.typeToggleBtn,
                isRefund && styles.typeToggleBtnRefundActive,
              ]}
              onPress={() => setIsRefund(true)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: isRefund }}
            >
              <Text
                style={[
                  styles.typeToggleText,
                  isRefund && styles.typeToggleTextRefundActive,
                ]}
              >
                Refund (−)
              </Text>
            </TouchableOpacity>
          </View>

          {!isEditing && prefill?.sourceNote ? (
            <View style={styles.autoBanner} accessibilityRole="text">
              <Text style={styles.autoBannerText}>
                ⚡ {prefill.sourceNote}
              </Text>
            </View>
          ) : null}

          {errorMessage ? (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Description</Text>
            <TextInput
              style={styles.input}
              value={description}
              onChangeText={(value) => {
                setDescription(value);
                setErrorMessage(null);
              }}
              placeholder="e.g. Grocery run"
              placeholderTextColor="#64748b"
              accessibilityLabel="Expense description"
            />
          </View>

          <View style={styles.rowFields}>
            <View style={[styles.fieldGroup, styles.halfField]}>
              <Text style={styles.label}>Amount (₹)</Text>
              <TextInput
                style={styles.input}
                value={amount}
                onChangeText={handleAmountChange}
                placeholder="0.00"
                placeholderTextColor="#64748b"
                keyboardType="decimal-pad"
                accessibilityLabel="Expense amount"
              />
            </View>

            <View style={[styles.fieldGroup, styles.halfField]}>
              <Text style={styles.label}>Date</Text>
              {Platform.OS === 'web' ? (
                React.createElement('input', {
                  type: 'date',
                  value: date,
                  onChange: (e: { target: { value: string } }) => {
                    setDate(e.target.value);
                    setErrorMessage(null);
                  },
                  style: {
                    height: 44,
                    width: '100%',
                    boxSizing: 'border-box',
                    borderRadius: 10,
                    border: '1px solid #334155',
                    backgroundColor: '#1e293b',
                    colorScheme: 'dark',
                    padding: '0 12px',
                    fontSize: 15,
                    color: '#f8fafc',
                    fontFamily:
                      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
                  },
                })
              ) : (
                <TouchableOpacity
                  style={styles.dateTrigger}
                  onPress={() => setDatePickerOpen(true)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Select expense date"
                >
                  <Text style={styles.dateTriggerText}>
                    {formatDisplayDate(date)}
                  </Text>
                  <Text style={styles.dropdownChevron}>▾</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>

          {datePickerOpen && Platform.OS === 'android' ? (
            <DateTimePicker
              value={selectedDateObject}
              mode="date"
              display="calendar"
              onChange={handleDateChange}
            />
          ) : null}

          {Platform.OS === 'ios' ? (
            <Modal
              visible={datePickerOpen}
              transparent
              animationType="fade"
              onRequestClose={() => setDatePickerOpen(false)}
            >
              <View style={styles.modalBackdrop}>
                <TouchableOpacity
                  style={styles.modalDismissArea}
                  activeOpacity={1}
                  onPress={() => setDatePickerOpen(false)}
                />
                <View style={styles.modalSheet}>
                  <View style={styles.modalHeader}>
                    <Text style={styles.modalTitle}>Select Date</Text>
                    <TouchableOpacity
                      onPress={() => setDatePickerOpen(false)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={styles.modalCloseText}>Done</Text>
                    </TouchableOpacity>
                  </View>
                  <DateTimePicker
                    value={selectedDateObject}
                    mode="date"
                    display="spinner"
                    onChange={handleDateChange}
                  />
                </View>
              </View>
            </Modal>
          ) : null}

          <View style={styles.fieldGroup}>
            <View style={styles.categoryLabelRow}>
              <Text style={styles.label}>
                {categorySplitMode ? 'Category Splits' : 'Category'}
              </Text>
              <TouchableOpacity
                style={styles.splitTogglePill}
                onPress={handleToggleCategorySplitMode}
                activeOpacity={0.8}
              >
                <Text style={styles.splitTogglePillText}>
                  {categorySplitMode
                    ? 'Single Category'
                    : 'Split by Category'}
                </Text>
              </TouchableOpacity>
            </View>

            {categorySplitMode ? (
              <View style={styles.catSplitCard}>
                {categorySplits.map((row, idx) => {
                  const rowCat =
                    localCategories.find((c) => c.id === row.categoryId) ?? null;
                  return (
                    <View key={row.key} style={styles.catSplitRow}>
                      <View style={styles.catSplitTopRow}>
                        <TouchableOpacity
                          style={[styles.dropdownTrigger, styles.catSplitPicker]}
                          onPress={() => {
                            setActiveSplitIndex(idx);
                            setCategorySearch('');
                            setShowQuickCreate(false);
                            setCategoryPickerOpen(true);
                          }}
                          activeOpacity={0.8}
                        >
                          <View style={styles.dropdownTriggerContent}>
                            {rowCat ? (
                              <>
                                <View
                                  style={[
                                    styles.categoryDot,
                                    {
                                      backgroundColor:
                                        rowCat.color || '#64748b',
                                    },
                                  ]}
                                />
                                <Text
                                  style={styles.dropdownTriggerText}
                                  numberOfLines={1}
                                >
                                  {rowCat.icon ? `${rowCat.icon} ` : ''}
                                  {rowCat.name}
                                </Text>
                              </>
                            ) : (
                              <Text style={styles.dropdownPlaceholder}>
                                Select category
                              </Text>
                            )}
                          </View>
                          <Text style={styles.dropdownChevron}>▾</Text>
                        </TouchableOpacity>

                        <TextInput
                          style={styles.catSplitAmountInput}
                          value={row.amount}
                          onFocus={() => scrollSplitRowIntoView(idx)}
                          onChangeText={(val) => {
                            setCategorySplits((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, amount: val } : item
                              )
                            );
                            setErrorMessage(null);
                          }}
                          placeholder="₹0"
                          placeholderTextColor="#64748b"
                          keyboardType="decimal-pad"
                        />

                        {categorySplits.length > 2 ? (
                          <TouchableOpacity
                            style={styles.catSplitRemoveBtn}
                            onPress={() =>
                              setCategorySplits((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                          >
                            <Text style={styles.catSplitRemoveText}>×</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <TextInput
                        style={styles.catSplitDescInput}
                        value={row.description}
                        onFocus={() => scrollSplitRowIntoView(idx)}
                        onChangeText={(val) =>
                          setCategorySplits((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, description: val } : item
                            )
                          )
                        }
                        placeholder={`Label (optional, defaults to "${description || 'main description'}")`}
                        placeholderTextColor="#64748b"
                      />
                    </View>
                  );
                })}

                <View style={styles.catSplitFooter}>
                  <Text
                    style={[
                      styles.catSplitSummary,
                      Math.abs(categorySplitSum - (Number(amount) || 0)) <= 0.01 &&
                      (Number(amount) || 0) > 0
                        ? styles.catSplitBalanced
                        : styles.catSplitUnbalanced,
                    ]}
                  >
                    Allocated ₹{categorySplitSum.toFixed(2)} / ₹
                    {(Number(amount) || 0).toFixed(2)}
                  </Text>
                  <View style={styles.catSplitActions}>
                    <TouchableOpacity
                      style={styles.catSplitHelperBtn}
                      onPress={handleFillRemainder}
                    >
                      <Text style={styles.catSplitHelperText}>Fill Remainder</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.catSplitHelperBtn}
                      onPress={() =>
                        setCategorySplits((prev) => [
                          ...prev,
                          {
                            key: `split-${Date.now()}-${prev.length + 1}`,
                            categoryId: null,
                            amount: '',
                            description: '',
                          },
                        ])
                      }
                    >
                      <Text style={styles.catSplitHelperText}>+ Add Row</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            ) : (
            <TouchableOpacity
              style={styles.dropdownTrigger}
              onPress={() => {
                setActiveSplitIndex(null);
                setCategorySearch('');
                setShowQuickCreate(false);
                setCategoryPickerOpen(true);
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Select expense category"
            >
              <View style={styles.dropdownTriggerContent}>
                {selectedCategory ? (
                  <>
                    <View
                      style={[
                        styles.categoryDot,
                        { backgroundColor: selectedCategory.color || '#64748b' },
                      ]}
                    />
                    <Text style={styles.dropdownTriggerText}>
                      {selectedCategory.icon ? `${selectedCategory.icon}  ` : ''}
                      {selectedCategory.name}
                    </Text>
                  </>
                ) : (
                  <Text style={styles.dropdownPlaceholder}>
                    {loadingCategories && categories.length === 0
                      ? 'Loading categories...'
                      : 'Uncategorized (tap to select)'}
                  </Text>
                )}
              </View>
              <Text style={styles.dropdownChevron}>▾</Text>
            </TouchableOpacity>
            )}

            <Modal
              visible={categoryPickerOpen}
              transparent
              animationType="fade"
              onRequestClose={() => setCategoryPickerOpen(false)}
            >
              <View
                style={[
                  styles.modalBackdrop,
                  keyboardHeight > 0 && { paddingBottom: keyboardHeight },
                ]}
              >
                <TouchableOpacity
                  style={styles.modalDismissArea}
                  activeOpacity={1}
                  onPress={() => setCategoryPickerOpen(false)}
                />
                <View
                  style={[
                    styles.modalSheet,
                    keyboardHeight > 0 && {
                      maxHeight: '85%',
                      paddingBottom: 12,
                    },
                  ]}
                >
                  <View style={styles.modalHeader}>
                    <Text style={styles.modalTitle}>Select Category</Text>
                    <View style={styles.modalHeaderActions}>
                      <TouchableOpacity
                        onPress={() => setShowQuickCreate((prev) => !prev)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.modalNewText}>
                          {showQuickCreate ? 'Back' : '+ New'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          setShowQuickCreate(false);
                          setCategoryPickerOpen(false);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.modalCloseText}>Close</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {showQuickCreate ? (
                    <View style={styles.quickCreateBox}>
                      <TextInput
                        style={styles.modalSearchInput}
                        value={newCatName}
                        onChangeText={setNewCatName}
                        placeholder="Category name (e.g. Pet Care)"
                        placeholderTextColor="#64748b"
                        autoFocus
                      />
                      <TextInput
                        style={styles.modalSearchInput}
                        value={newCatBudget}
                        onChangeText={setNewCatBudget}
                        placeholder="Monthly budget ₹ (optional)"
                        placeholderTextColor="#64748b"
                        keyboardType="decimal-pad"
                      />
                      <View style={styles.quickSwatchRow}>
                        {['#6366f1', '#f97316', '#22c55e', '#ef4444', '#3b82f6', '#ec4899'].map(
                          (hex) => (
                            <TouchableOpacity
                              key={hex}
                              style={[
                                styles.quickSwatch,
                                { backgroundColor: hex },
                                newCatColor === hex && styles.quickSwatchSelected,
                              ]}
                              onPress={() => setNewCatColor(hex)}
                            />
                          )
                        )}
                      </View>
                      <View style={styles.quickEmojiRow}>
                        {['🍔', '🚗', '💡', '🎬', '🛍️', '🛒', '💊', '🏠', '✈️', '☕', '🐾', '📦'].map(
                          (em) => (
                            <TouchableOpacity
                              key={em}
                              style={[
                                styles.quickEmojiBtn,
                                newCatIcon === em && styles.quickEmojiBtnSelected,
                              ]}
                              onPress={() => setNewCatIcon(em)}
                            >
                              <Text style={styles.quickEmojiText}>{em}</Text>
                            </TouchableOpacity>
                          )
                        )}
                        <TextInput
                          style={styles.quickEmojiInput}
                          value={newCatIcon}
                          onChangeText={setNewCatIcon}
                          placeholder="😀"
                          placeholderTextColor="#64748b"
                          maxLength={8}
                          accessibilityLabel="Custom category emoji"
                        />
                      </View>
                      <TouchableOpacity
                        style={[
                          styles.quickCreateBtn,
                          creatingCat && styles.submitButtonDisabled,
                        ]}
                        onPress={() => void handleQuickCreateCategory()}
                        disabled={creatingCat}
                      >
                        {creatingCat ? (
                          <ActivityIndicator size="small" color="#ffffff" />
                        ) : (
                          <Text style={styles.quickCreateBtnText}>
                            Create & Select
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                  <TextInput
                    style={styles.modalSearchInput}
                    value={categorySearch}
                    onChangeText={setCategorySearch}
                    placeholder="Search category, medicine, dinner..."
                    placeholderTextColor="#64748b"
                    autoFocus
                    clearButtonMode="while-editing"
                    autoCorrect={false}
                  />

                  <FlatList
                    data={[
                      {
                        id: -1,
                        name: 'Uncategorized',
                        color: '#94a3b8',
                        icon: '📦',
                        isUncategorized: true,
                        matchedAlias: null as string | null,
                      },
                      ...filteredCategories.map(({ category, matchedAlias }) => ({
                        ...category,
                        isUncategorized: false,
                        matchedAlias,
                      })),
                    ]}
                    keyExtractor={(item) => String(item.id)}
                    keyboardShouldPersistTaps="handled"
                    style={styles.modalList}
                    contentContainerStyle={{ paddingBottom: 16 }}
                    ListEmptyComponent={
                      <Text style={styles.modalEmptyText}>
                        No matching categories
                      </Text>
                    }
                    renderItem={({ item }) => {
                      const currentTargetCatId =
                        activeSplitIndex !== null
                          ? categorySplits[activeSplitIndex]?.categoryId ?? null
                          : selectedCategoryId;
                      const isSelected = item.isUncategorized
                        ? currentTargetCatId === null
                        : currentTargetCatId === item.id;
                      return (
                        <TouchableOpacity
                          style={[
                            styles.modalOptionRow,
                            isSelected && styles.modalOptionRowSelected,
                          ]}
                          onPress={() => {
                            const nextId = item.isUncategorized ? null : item.id;
                            if (activeSplitIndex !== null) {
                              setCategorySplits((prev) =>
                                prev.map((row, idx) =>
                                  idx === activeSplitIndex
                                    ? { ...row, categoryId: nextId }
                                    : row
                                )
                              );
                            } else {
                              setSelectedCategoryId(nextId);
                            }
                            setActiveSplitIndex(null);
                            setCategoryPickerOpen(false);
                          }}
                          activeOpacity={0.75}
                        >
                          <View style={styles.modalOptionLeft}>
                            <View
                              style={[
                                styles.categoryDot,
                                { backgroundColor: item.color || '#64748b' },
                              ]}
                            />
                            <View>
                              <Text style={styles.modalOptionText}>
                                {item.icon ? `${item.icon}  ` : ''}
                                {item.name}
                              </Text>
                              {item.matchedAlias ? (
                                <Text style={styles.modalAliasHint}>
                                  Matches &quot;{item.matchedAlias}&quot;
                                </Text>
                              ) : null}
                            </View>
                          </View>
                          {isSelected ? (
                            <Text style={styles.modalCheckmark}>✓</Text>
                          ) : null}
                        </TouchableOpacity>
                      );
                    }}
                  />
                    </>
                  )}
                </View>
              </View>
            </Modal>
          </View>

          {enableContributors ? (
          <View style={styles.splitSection}>
            <View style={styles.splitHeader}>
              <View>
                <Text style={styles.label}>Contributors Split</Text>
                <Text style={styles.splitSummary}>
                  {selectedCount} selected • Allocated ₹
                  {allocatedTotal.toFixed(2)}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.splitEquallyButton}
                onPress={handleSplitEqually}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Split Equally"
              >
                <Text style={styles.splitEquallyText}>Split Equally</Text>
              </TouchableOpacity>
            </View>

            {members.map((member) => {
              const entry = splits[member.id] ?? {
                selected: false,
                amount: '',
              };
              const displayName =
                member.id === currentUserId
                  ? `${member.name || 'You'} (You)`
                  : member.name || member.email || `Member #${member.id}`;

              return (
                <View key={member.id} style={styles.memberRow}>
                  <TouchableOpacity
                    style={[
                      styles.memberChip,
                      entry.selected && styles.memberChipSelected,
                    ]}
                    onPress={() => handleToggleMember(member.id)}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityState={{ selected: entry.selected }}
                  >
                    <View
                      style={[
                        styles.checkbox,
                        entry.selected && styles.checkboxSelected,
                      ]}
                    >
                      {entry.selected ? (
                        <Text style={styles.checkmark}>✓</Text>
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.memberName,
                        entry.selected && styles.memberNameSelected,
                      ]}
                      numberOfLines={1}
                    >
                      {displayName}
                    </Text>
                  </TouchableOpacity>

                  <TextInput
                    style={[
                      styles.memberAmountInput,
                      !entry.selected && styles.memberAmountInputDisabled,
                    ]}
                    value={entry.amount}
                    onChangeText={(value) =>
                      handleMemberAmountChange(member.id, value)
                    }
                    editable={entry.selected}
                    placeholder="0.00"
                    placeholderTextColor="#64748b"
                    keyboardType="decimal-pad"
                    accessibilityLabel={`Contribution for ${displayName}`}
                  />
                </View>
              );
            })}
          </View>
          ) : null}

            <TouchableOpacity
            style={[
              styles.submitButton,
              isRefund && styles.submitButtonRefund,
              submitting && styles.submitButtonDisabled,
            ]}
            onPress={() => void handleSubmit()}
            disabled={submitting}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={
              isEditing
                ? isRefund
                  ? 'Update Refund'
                  : 'Update Expense'
                : isRefund
                ? 'Save Refund'
                : 'Save Expense'
            }
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <Text style={styles.submitButtonText}>
                {isEditing
                  ? isRefund
                    ? 'Update Refund'
                    : 'Update Expense'
                  : isRefund
                  ? 'Save Refund'
                  : 'Save Expense'}
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>
        </WebPullToRefresh>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 36,
  },
  header: {
    marginBottom: 14,
  },
  typeToggleRow: {
    flexDirection: 'row',
    backgroundColor: '#111827',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 4,
    marginBottom: 14,
    gap: 6,
  },
  typeToggleBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeToggleBtnExpenseActive: {
    backgroundColor: '#312e81',
  },
  typeToggleBtnRefundActive: {
    backgroundColor: 'rgba(22, 163, 74, 0.22)',
    borderWidth: 1,
    borderColor: '#4ade80',
  },
  typeToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#94a3b8',
  },
  typeToggleTextActive: {
    color: '#e0e7ff',
  },
  typeToggleTextRefundActive: {
    color: '#4ade80',
  },
  submitButtonRefund: {
    backgroundColor: '#16a34a',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#f8fafc',
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: '#94a3b8',
    marginTop: 2,
  },
  autoBanner: {
    backgroundColor: '#1e1b4b',
    borderWidth: 1,
    borderColor: '#4338ca',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  autoBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#a5b4fc',
  },
  errorBanner: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#f87171',
  },
  fieldGroup: {
    marginBottom: 14,
  },
  rowFields: {
    flexDirection: 'row',
    gap: 12,
  },
  halfField: {
    flex: 1,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#cbd5e1',
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
    fontSize: 15,
    color: '#f8fafc',
  },
  dateTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  dateTriggerText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#f8fafc',
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 46,
  },
  dropdownTriggerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  dropdownTriggerText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#f8fafc',
  },
  dropdownPlaceholder: {
    fontSize: 15,
    color: '#94a3b8',
  },
  dropdownChevron: {
    fontSize: 16,
    color: '#94a3b8',
    marginLeft: 8,
  },
  categoryDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: '#111827',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
    maxHeight: '70%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#f8fafc',
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#818cf8',
  },
  modalSearchInput: {
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
    fontSize: 15,
    color: '#f8fafc',
    marginBottom: 10,
  },
  modalList: {
    flexGrow: 0,
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  modalOptionRowSelected: {
    backgroundColor: '#1e1b4b',
  },
  modalOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalOptionText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#f8fafc',
  },
  modalAliasHint: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 1,
  },
  modalCheckmark: {
    fontSize: 16,
    fontWeight: '700',
    color: '#818cf8',
  },
  modalEmptyText: {
    textAlign: 'center',
    color: '#94a3b8',
    fontSize: 14,
    paddingVertical: 20,
  },
  splitSection: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 12,
    padding: 14,
    marginBottom: 20,
  },
  splitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 10,
  },
  splitSummary: {
    fontSize: 12,
    color: '#94a3b8',
  },
  splitEquallyButton: {
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#1d4ed8',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  splitEquallyText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#60a5fa',
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 10,
  },
  memberChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 8,
  },
  memberChipSelected: {
    backgroundColor: '#172554',
    borderColor: '#93c5fd',
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#94a3b8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#111827',
  },
  checkboxSelected: {
    backgroundColor: '#60a5fa',
    borderColor: '#60a5fa',
  },
  checkmark: {
    fontSize: 11,
    fontWeight: '700',
    color: '#ffffff',
  },
  memberName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: '#94a3b8',
  },
  memberNameSelected: {
    fontWeight: '600',
    color: '#f8fafc',
  },
  memberAmountInput: {
    width: 96,
    height: 40,
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
    textAlign: 'right',
  },
  memberAmountInputDisabled: {
    backgroundColor: '#1e293b',
    color: '#94a3b8',
    borderColor: '#1e293b',
  },
  modalHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  modalNewText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4ade80',
  },
  quickCreateBox: {
    gap: 10,
    paddingBottom: 12,
  },
  quickSwatchRow: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 2,
  },
  quickSwatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  quickSwatchSelected: {
    borderColor: '#0f172a',
  },
  quickEmojiRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  quickEmojiBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1e293b',
    backgroundColor: '#0b1120',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickEmojiBtnSelected: {
    borderColor: '#818cf8',
    backgroundColor: '#1e1b4b',
  },
  quickEmojiText: {
    fontSize: 17,
  },
  quickEmojiInput: {
    width: 52,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#111827',
    textAlign: 'center',
    fontSize: 17,
    color: '#f8fafc',
  },
  quickCreateBtn: {
    backgroundColor: '#818cf8',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  quickCreateBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  categoryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  splitTogglePill: {
    backgroundColor: '#1e1b4b',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  splitTogglePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#818cf8',
  },
  catSplitCard: {
    backgroundColor: '#111827',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 12,
    padding: 10,
    gap: 10,
  },
  catSplitRow: {
    gap: 6,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1f2937',
  },
  catSplitTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  catSplitPicker: {
    flex: 1,
    height: 42,
  },
  catSplitAmountInput: {
    width: 88,
    height: 42,
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
    textAlign: 'right',
  },
  catSplitRemoveBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#450a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  catSplitRemoveText: {
    color: '#f87171',
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 20,
  },
  catSplitDescInput: {
    height: 36,
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 8,
    paddingHorizontal: 10,
    fontSize: 13,
    color: '#f8fafc',
  },
  catSplitFooter: {
    gap: 8,
  },
  catSplitSummary: {
    fontSize: 12,
    fontWeight: '700',
  },
  catSplitBalanced: {
    color: '#4ade80',
  },
  catSplitUnbalanced: {
    color: '#f87171',
  },
  catSplitActions: {
    flexDirection: 'row',
    gap: 8,
  },
  catSplitHelperBtn: {
    backgroundColor: '#1e1b4b',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  catSplitHelperText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#818cf8',
  },
  submitButton: {
    backgroundColor: '#60a5fa',
    borderRadius: 12,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1e3a8a',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 3,
  },
  submitButtonDisabled: {
    opacity: 0.7,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
});
