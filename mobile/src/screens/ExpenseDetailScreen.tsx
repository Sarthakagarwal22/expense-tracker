import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { ExpenseDetailSkeleton } from '../components/Skeleton';
import { WebPullToRefresh } from '../components/WebPullToRefresh';
import {
  ActivityIndicator,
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
import { expensesApi } from '../services/api';
import { showAlert } from '../services/dialog';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { getCategoryBadgeColors } from '../utils/badgeColors';
import { formatSignedInr } from '../utils/formatCurrency';
import type {
  Expense,
  ExpenseContributor,
  Household,
  HouseholdMember,
} from '../types';

export interface ExpenseDetailScreenProps {
  expenseId: number;
  household: Household | null;
  onEdit: (expense: Expense) => void;
  onDeleted: () => void;
  refreshKey?: number;
}

const ICON_FALLBACK_MAP: Record<string, string> = {
  utensils: '🍽️',
  food: '🍽️',
  groceries: '🛒',
  'shopping-cart': '🛒',
  shopping: '🛍️',
  car: '🚗',
  transport: '🚌',
  home: '🏠',
  housing: '🏠',
  utilities: '💡',
  bolt: '⚡',
  entertainment: '🎬',
  film: '🎬',
  health: '🏥',
  heart: '❤️',
  travel: '✈️',
  plane: '✈️',
  coffee: '☕',
  tag: '🏷️',
};

function getCategoryBadgeIcon(
  icon?: string | null,
  categoryName?: string | null
): string {
  const trimmedIcon = icon?.trim();
  if (trimmedIcon) {
    const mapped = ICON_FALLBACK_MAP[trimmedIcon.toLowerCase()];
    if (mapped) {
      return mapped;
    }
    if (/[^\u0000-\u007F]/.test(trimmedIcon) || trimmedIcon.length <= 2) {
      return trimmedIcon;
    }
  }

  const label = categoryName?.trim() || trimmedIcon || 'Expense';
  return label.charAt(0).toUpperCase();
}

function formatCurrency(value: number): string {
  return formatSignedInr(value, 2);
}

function formatExpenseDate(dateValue: string): string {
  if (!dateValue) {
    return 'Unknown date';
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue.trim());
  const parsed = dateOnlyMatch
    ? new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3])
      )
    : new Date(dateValue);

  if (Number.isNaN(parsed.getTime())) {
    return dateValue;
  }

  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function extractErrorMessage(error: unknown, fallback: string): string {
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
  return fallback;
}

function resolveContributorInfo(
  contributor: ExpenseContributor,
  members: HouseholdMember[]
): { name: string; email: string } {
  const matchedMember = members.find((m) => m.id === contributor.user_id);
  const name =
    contributor.name?.trim() ||
    matchedMember?.name?.trim() ||
    `Member #${contributor.user_id}`;
  const email =
    contributor.email?.trim() ||
    matchedMember?.email?.trim() ||
    'No email available';
  return { name, email };
}

export const ExpenseDetailScreen: React.FC<ExpenseDetailScreenProps> = ({
  expenseId,
  household,
  onEdit,
  onDeleted,
  refreshKey = 0,
}) => {
  const [expense, setExpense] = useState<Expense | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const keyboardHeight = useKeyboardHeight();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [removingUserId, setRemovingUserId] = useState<number | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [contributorAmount, setContributorAmount] = useState<string>('');
  const [addingContributor, setAddingContributor] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState<boolean>(false);

  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadExpense = useCallback(
    async (isRefresh = false) => {
      const requestId = ++requestIdRef.current;

      if (isMountedRef.current) {
        setExpense(null);
        if (isRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
        setLoadError(null);
      }

      try {
        const fetched = await expensesApi.getById(expenseId);
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        setExpense(fetched);
      } catch (error) {
        if (!isMountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        setLoadError(extractErrorMessage(error, 'Failed to load expense details.'));
      } finally {
        if (isMountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [expenseId]
  );

  useEffect(() => {
    void loadExpense(false);
  }, [loadExpense]);

  const didMountRefreshRef = useRef(false);
  useEffect(() => {
    if (!didMountRefreshRef.current) {
      didMountRefreshRef.current = true;
      return;
    }
    void loadExpense(true);
  }, [refreshKey, loadExpense]);

  const householdMembers = useMemo(
    () => household?.members ?? [],
    [household?.members]
  );

  const contributors = useMemo(
    () => expense?.contributors ?? [],
    [expense?.contributors]
  );

  const availableMembers = useMemo(() => {
    const existingIds = new Set(contributors.map((c) => c.user_id));
    return householdMembers.filter((member) => !existingIds.has(member.id));
  }, [contributors, householdMembers]);

  useEffect(() => {
    if (availableMembers.length === 0) {
      setSelectedMemberId(null);
      return;
    }

    if (
      selectedMemberId === null ||
      !availableMembers.some((member) => member.id === selectedMemberId)
    ) {
      setSelectedMemberId(availableMembers[0].id);
    }
  }, [availableMembers, selectedMemberId]);

  const contributorsTotal = useMemo(
    () =>
      contributors.reduce((sum, item) => {
        const numeric = Number(item.amount);
        return sum + (Number.isFinite(numeric) ? numeric : 0);
      }, 0),
    [contributors]
  );

  const handleRemoveContributor = async (userId: number) => {
    if (removingUserId !== null || deleting) {
      return;
    }

    setActionError(null);
    setRemovingUserId(userId);

    try {
      const updated = await expensesApi.removeContributor(expenseId, userId);
      if (isMountedRef.current) {
        setExpense(updated);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setActionError(
          extractErrorMessage(error, 'Failed to remove contributor.')
        );
      }
    } finally {
      if (isMountedRef.current) {
        setRemovingUserId(null);
      }
    }
  };

  const handleAddContributor = async () => {
    if (addingContributor || deleting) {
      return;
    }

    if (selectedMemberId === null) {
      setActionError('Please select a household member to add.');
      return;
    }

    const parsedAmount = Number(contributorAmount.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setActionError('Please enter a valid contribution amount greater than 0.');
      return;
    }

    const signedAmount =
      expense && Number(expense.amount) < 0
        ? -Math.abs(parsedAmount)
        : parsedAmount;

    setActionError(null);
    setAddingContributor(true);

    try {
      const updated = await expensesApi.addContributor(
        expenseId,
        selectedMemberId,
        signedAmount
      );
      if (isMountedRef.current) {
        setExpense(updated);
        setContributorAmount('');
      }
    } catch (error) {
      if (isMountedRef.current) {
        setActionError(
          extractErrorMessage(error, 'Failed to add contributor.')
        );
      }
    } finally {
      if (isMountedRef.current) {
        setAddingContributor(false);
      }
    }
  };

  const confirmDeleteExpense = async () => {
    if (deleting) {
      return;
    }

    setActionError(null);
    setDeleting(true);

    try {
      await expensesApi.remove(expenseId);
      setDeleteModalVisible(false);
      if (isMountedRef.current) {
        onDeleted();
      }
    } catch (error) {
      if (isMountedRef.current) {
        setDeleting(false);
        setDeleteModalVisible(false);
        const message = extractErrorMessage(error, 'Failed to delete expense.');
        setActionError(message);
        showAlert('Delete Failed', message);
      }
    }
  };

  const handleDeletePress = () => {
    if (!expense || deleting) {
      return;
    }

    setDeleteModalVisible(true);
  };

  if (loading || refreshing) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
        <ExpenseDetailSkeleton />
      </SafeAreaView>
    );
  }

  if (loadError && !expense) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
        <View style={styles.centerContainer}>
          <View style={styles.errorStateCard}>
            <Text style={styles.errorStateTitle}>Unable to load expense</Text>
            <Text style={styles.errorStateMessage}>{loadError}</Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => void loadExpense(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (!expense) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
        <View style={styles.centerContainer}>
          <Text style={styles.loadingText}>Expense not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const categoryColor = expense.category_color || '#64748b';
  const categoryName = expense.category_name || 'Uncategorized';
  const categoryIcon = getCategoryBadgeIcon(
    expense.category_icon,
    expense.category_name
  );
  const formattedDate = formatExpenseDate(expense.date);
  const creatorName = expense.created_by_name?.trim() || 'Unknown';

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 96 : 0}
      >
        <WebPullToRefresh refreshing={refreshing} onRefresh={() => loadExpense(true)}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            Platform.OS !== 'ios' &&
              keyboardHeight > 0 && { paddingBottom: keyboardHeight + 24 },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadExpense(true)}
              tintColor="#818cf8"
            />
          }
        >
          <View style={styles.heroCard}>
            <View
              style={[
                styles.categoryBadge,
                {
                  ...getCategoryBadgeColors(categoryColor),
                  borderWidth: 1.5,
                },
              ]}
            >
              <Text style={[styles.categoryBadgeIcon, { color: '#f8fafc' }]}>
                {categoryIcon}
              </Text>
              <Text style={[styles.categoryBadgeText, { color: '#f8fafc' }]}>
                {categoryName}
              </Text>
            </View>

            <Text
              style={[
                styles.heroAmount,
                Number(expense.amount) < 0 && { color: '#4ade80' },
              ]}
            >
              {formatCurrency(expense.amount)}
            </Text>
            {Number(expense.amount) < 0 ? (
              <View style={styles.refundHeroBadge}>
                <Text style={styles.refundHeroBadgeText}>Refund</Text>
              </View>
            ) : null}

            <Text style={styles.description}>{expense.description}</Text>

            <View style={styles.metaDivider} />

            <View style={styles.metaRow}>
              <View style={styles.metaItem}>
                <Text style={styles.metaLabel}>Date</Text>
                <Text style={styles.metaValue}>{formattedDate}</Text>
              </View>
              <View style={styles.metaItem}>
                <Text style={styles.metaLabel}>Created By</Text>
                <Text style={styles.metaValue}>{creatorName}</Text>
              </View>
            </View>
          </View>

          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[styles.editButton, deleting && styles.buttonDisabled]}
              onPress={() => onEdit(expense)}
              disabled={deleting}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Text style={styles.editButtonText}>Edit Expense</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.deleteButton, deleting && styles.buttonDisabled]}
              onPress={handleDeletePress}
              disabled={deleting}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              {deleting ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text style={styles.deleteButtonText}>Delete</Text>
              )}
            </TouchableOpacity>
          </View>

          {actionError ? (
            <View style={styles.actionErrorBanner}>
              <Text style={styles.actionErrorText}>{actionError}</Text>
            </View>
          ) : null}

          {household?.enable_contributors !== false ? (
          <>
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                Contributors ({contributors.length})
              </Text>
              <Text style={styles.sectionSubtitle}>
                Total: {formatCurrency(contributorsTotal)}
              </Text>
            </View>

            {contributors.length === 0 ? (
              <Text style={styles.emptyContributorsText}>
                No contributors assigned to this expense yet.
              </Text>
            ) : (
              contributors.map((contributor, index) => {
                const { name, email } = resolveContributorInfo(
                  contributor,
                  householdMembers
                );
                const isRemoving = removingUserId === contributor.user_id;
                const isLast = index === contributors.length - 1;

                return (
                  <View
                    key={`${contributor.user_id}-${contributor.id ?? index}`}
                    style={[
                      styles.contributorRow,
                      isLast && styles.contributorRowLast,
                    ]}
                  >
                    <View style={styles.contributorAvatar}>
                      <Text style={styles.contributorAvatarText}>
                        {name.charAt(0).toUpperCase()}
                      </Text>
                    </View>

                    <View style={styles.contributorInfo}>
                      <Text
                        style={styles.contributorName}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {name}
                      </Text>
                      <Text
                        style={styles.contributorEmail}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                      >
                        {email}
                      </Text>
                    </View>

                    <View style={styles.contributorRight}>
                      <Text style={styles.contributorAmount}>
                        {formatCurrency(contributor.amount)}
                      </Text>
                      <TouchableOpacity
                        style={[
                          styles.removeButton,
                          (isRemoving || removingUserId !== null || deleting) &&
                            styles.buttonDisabled,
                        ]}
                        onPress={() =>
                          void handleRemoveContributor(contributor.user_id)
                        }
                        disabled={
                          isRemoving || removingUserId !== null || deleting
                        }
                        activeOpacity={0.75}
                        accessibilityRole="button"
                      >
                        {isRemoving ? (
                          <ActivityIndicator size="small" color="#dc2626" />
                        ) : (
                          <Text style={styles.removeButtonText}>Remove</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>

          <View style={styles.sectionCard}>
            <Text style={styles.sectionTitle}>Add Contributor</Text>

            {householdMembers.length === 0 ? (
              <Text style={styles.emptyAddText}>
                No household members available to add.
              </Text>
            ) : availableMembers.length === 0 ? (
              <Text style={styles.emptyAddText}>
                All household members are already contributors.
              </Text>
            ) : (
              <>
                <Text style={styles.inputLabel}>Select Member</Text>
                <View style={styles.memberChipsContainer}>
                  {availableMembers.map((member) => {
                    const isSelected = member.id === selectedMemberId;
                    return (
                      <TouchableOpacity
                        key={member.id}
                        style={[
                          styles.memberChip,
                          isSelected && styles.memberChipSelected,
                        ]}
                        onPress={() => setSelectedMemberId(member.id)}
                        disabled={addingContributor || deleting}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                      >
                        <Text
                          style={[
                            styles.memberChipName,
                            isSelected && styles.memberChipNameSelected,
                          ]}
                          numberOfLines={1}
                        >
                          {member.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.inputLabel}>Contribution Amount</Text>
                <View style={styles.addInputRow}>
                  <View style={styles.amountInputWrapper}>
                    <Text style={styles.currencyPrefix}>₹</Text>
                    <TextInput
                      style={styles.amountInput}
                      value={contributorAmount}
                      onChangeText={setContributorAmount}
                      placeholder="0.00"
                      placeholderTextColor="#64748b"
                      keyboardType="decimal-pad"
                      editable={!addingContributor && !deleting}
                    />
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.addButton,
                      (addingContributor || deleting) && styles.buttonDisabled,
                    ]}
                    onPress={() => void handleAddContributor()}
                    disabled={addingContributor || deleting}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                  >
                    {addingContributor ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Text style={styles.addButtonText}>Add</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
          </>
          ) : null}
        </ScrollView>
        </WebPullToRefresh>
      </KeyboardAvoidingView>

      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deleting) setDeleteModalVisible(false);
        }}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>Delete Expense</Text>
            <Text style={styles.confirmMessage}>
              Are you sure you want to delete &quot;{expense.description}&quot; (
              {formatCurrency(expense.amount)})? This action cannot be undone.
            </Text>
            <View style={styles.confirmActions}>
              <TouchableOpacity
                style={styles.confirmCancelBtn}
                onPress={() => setDeleteModalVisible(false)}
                disabled={deleting}
                activeOpacity={0.8}
              >
                <Text style={styles.confirmCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmDeleteBtn, deleting && styles.buttonDisabled]}
                onPress={() => void confirmDeleteExpense()}
                disabled={deleting}
                activeOpacity={0.8}
              >
                {deleting ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.confirmDeleteText}>Delete</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0b1120',
  },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  confirmTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#f8fafc',
    marginBottom: 8,
  },
  confirmMessage: {
    fontSize: 14,
    color: '#94a3b8',
    lineHeight: 20,
    marginBottom: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
  },
  confirmCancelBtn: {
    flex: 1,
    backgroundColor: '#1e293b',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  confirmCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#cbd5e1',
  },
  confirmDeleteBtn: {
    flex: 1,
    backgroundColor: '#dc2626',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  confirmDeleteText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    fontWeight: '500',
    color: '#94a3b8',
  },
  errorStateCard: {
    width: '100%',
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#7f1d1d',
    alignItems: 'center',
  },
  errorStateTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#991b1b',
    marginBottom: 6,
  },
  errorStateMessage: {
    fontSize: 14,
    color: '#f87171',
    textAlign: 'center',
    marginBottom: 16,
  },
  retryButton: {
    backgroundColor: '#60a5fa',
    borderRadius: 10,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  heroCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#1e293b',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    marginBottom: 14,
  },
  categoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 14,
    gap: 6,
  },
  categoryBadgeIcon: {
    fontSize: 14,
    fontWeight: '700',
  },
  categoryBadgeText: {
    fontSize: 13,
    fontWeight: '700',
  },
  heroAmount: {
    fontSize: 36,
    fontWeight: '800',
    color: '#f8fafc',
    letterSpacing: -0.5,
    marginBottom: 8,
  },
  refundHeroBadge: {
    backgroundColor: 'rgba(74, 222, 128, 0.14)',
    borderColor: '#4ade80',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginBottom: 8,
  },
  refundHeroBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4ade80',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  description: {
    fontSize: 17,
    fontWeight: '600',
    color: '#cbd5e1',
    textAlign: 'center',
    lineHeight: 23,
  },
  metaDivider: {
    height: 1,
    width: '100%',
    backgroundColor: '#1e293b',
    marginVertical: 16,
  },
  metaRow: {
    flexDirection: 'row',
    width: '100%',
    justifyContent: 'space-between',
    gap: 12,
  },
  metaItem: {
    flex: 1,
    backgroundColor: '#0b1120',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  metaLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  metaValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  editButton: {
    flex: 1,
    backgroundColor: '#60a5fa',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  deleteButton: {
    backgroundColor: '#dc2626',
    borderRadius: 12,
    paddingHorizontal: 22,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 96,
  },
  deleteButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  actionErrorBanner: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  actionErrorText: {
    color: '#f87171',
    fontSize: 13,
    fontWeight: '600',
  },
  sectionCard: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
    marginBottom: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#f8fafc',
  },
  sectionSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#94a3b8',
  },
  emptyContributorsText: {
    fontSize: 13,
    color: '#94a3b8',
    paddingVertical: 8,
  },
  contributorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1f2937',
  },
  contributorRowLast: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  contributorAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#172554',
    borderWidth: 1,
    borderColor: '#1d4ed8',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  contributorAvatarText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#60a5fa',
  },
  contributorInfo: {
    flex: 1,
    marginRight: 10,
  },
  contributorName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#f8fafc',
  },
  contributorEmail: {
    fontSize: 12,
    color: '#94a3b8',
    marginTop: 1,
  },
  contributorRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  contributorAmount: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8fafc',
  },
  removeButton: {
    backgroundColor: '#450a0a',
    borderWidth: 1,
    borderColor: '#7f1d1d',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minWidth: 64,
    alignItems: 'center',
  },
  removeButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#f87171',
  },
  emptyAddText: {
    fontSize: 13,
    color: '#94a3b8',
    marginTop: 8,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#94a3b8',
    marginTop: 12,
    marginBottom: 8,
  },
  memberChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  memberChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#334155',
  },
  memberChipSelected: {
    backgroundColor: '#172554',
    borderColor: '#60a5fa',
  },
  memberChipName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#cbd5e1',
  },
  memberChipNameSelected: {
    color: '#93c5fd',
  },
  addInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  amountInputWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0b1120',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  currencyPrefix: {
    fontSize: 15,
    fontWeight: '700',
    color: '#94a3b8',
    marginRight: 4,
  },
  amountInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#f8fafc',
    paddingVertical: 0,
  },
  addButton: {
    backgroundColor: '#60a5fa',
    borderRadius: 10,
    height: 44,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 76,
  },
  addButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
