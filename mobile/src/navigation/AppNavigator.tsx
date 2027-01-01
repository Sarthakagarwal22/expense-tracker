import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  NavigationContainer,
  createNavigationContainerRef,
  type LinkingOptions,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';

const PENDING_SMS_URL_KEY = 'expense_tracker_pending_sms_url';

function isSmsUrl(url: string | null | undefined): boolean {
  if (!url) {
    return false;
  }
  if (/add-from-sms(?:[?#]|$)/i.test(url)) {
    return true;
  }
  // React Navigation strips unrecognized paths like /add-from-sms to /
  // while keeping the #sender=...&text=... hash fragment intact.
  const hashIdx = url.indexOf('#');
  if (hashIdx !== -1) {
    const hashParams = new URLSearchParams(url.slice(hashIdx + 1));
    return (
      hashParams.has('text') &&
      (hashParams.has('sender') || hashParams.get('mode') === 'review')
    );
  }
  return false;
}

// Capture at module load before App/NavigationContainer mounts and rewrites the URL
let initialWebSmsUrl: string | null =
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  isSmsUrl(window.location.href)
    ? window.location.href
    : null;
import { LoginScreen } from '../screens/LoginScreen';
import { DashboardScreen } from '../screens/DashboardScreen';
import { ExpensesScreen } from '../screens/ExpensesScreen';
import { CategoriesScreen } from '../screens/CategoriesScreen';
import { HouseholdsScreen } from '../screens/HouseholdsScreen';
import { StatsScreen } from '../screens/StatsScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { AutomationScreen } from '../screens/AutomationScreen';
import { AddExpenseScreen } from '../screens/AddExpenseScreen';
import { ExpenseDetailScreen } from '../screens/ExpenseDetailScreen';
import { HouseholdOnboardingScreen } from '../screens/HouseholdOnboardingScreen';
import { expensesApi } from '../services/api';
import {
  parseBankNotification,
  toExpensePrefill,
} from '../services/notificationParser';
import {
  sendAutoAddedExpenseNotification,
  subscribeToExpenseNotificationTaps,
} from '../services/notifications';
import { showAlert } from '../services/dialog';
import type {
  Category,
  ExpensePrefill,
  Household,
  MainTabParamList,
  ParsedBankExpense,
  RootStackParamList,
  User,
} from '../types';

export interface AppNavigatorProps {
  user: User | null;
  households: Household[];
  activeHouseholdId: number | null;
  household: Household | null;
  categories: Category[];
  onTokenReceived: (token: string) => Promise<void>;
  onLogout: () => void;
  onHouseholdReady: (household: Household) => Promise<void>;
  onSelectHousehold: (id: number) => void;
  onRefreshHouseholds: () => Promise<void>;
  onRefreshCategories: () => Promise<void>;
  onEnsureMembersLoaded: () => Promise<void>;
  onEnsureCategoriesLoaded: () => Promise<void>;
}

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();

const linkingConfig: LinkingOptions<RootStackParamList> = {
  prefixes: [
    Linking.createURL('/'),
    'expensetracker://',
    ...(Platform.OS === 'web' && typeof window !== 'undefined'
      ? [window.location.origin]
      : []),
  ],
  config: {
    screens: {
      Login: 'login',
      MainTabs: {
        path: '',
        screens: {
          Dashboard: '',
          Expenses: 'expenses',
          Stats: 'stats',
          Categories: 'budget',
          Households: 'households',
        },
      },
      Profile: 'profile',
      Automation: 'automation',
      AddExpense: 'expenses/new',
      ExpenseDetail: {
        path: 'expenses/:expenseId',
        parse: {
          expenseId: (value: string) => Number(value),
        },
        stringify: {
          expenseId: (value: number) => String(value),
        },
      },
    },
  },
};

function renderTabIcon(icon: string) {
  return ({ focused }: { focused: boolean }) => (
    <Text style={[styles.tabIcon, focused && styles.tabIconFocused]}>
      {icon}
    </Text>
  );
}

function renderHeaderBackButton(onPress: () => void) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={styles.headerBackButton}
      accessibilityRole="button"
      accessibilityLabel="Go back"
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
    >
      <Text style={styles.headerBackIcon}>←</Text>
    </TouchableOpacity>
  );
}

/**
 * Root navigation container managing authentication flow, household onboarding,
 * bottom tabs, and expense detail/creation stack screens.
 */
export const AppNavigator: React.FC<AppNavigatorProps> = ({
  user,
  households,
  activeHouseholdId,
  household,
  categories,
  onTokenReceived,
  onLogout,
  onHouseholdReady,
  onSelectHousehold,
  onRefreshHouseholds,
  onRefreshCategories,
  onEnsureMembersLoaded,
  onEnsureCategoriesLoaded,
}) => {
  const [refreshKey, setRefreshKey] = useState(0);
  const insets = useSafeAreaInsets();
  const tabBottomPadding = Math.max(insets.bottom, 10);
  const lastHandledSmsUrlRef = useRef<string | null>(null);
  const handledRefIdsRef = useRef<Set<string>>(new Set());
  const pendingExpenseIdRef = useRef<number | null>(null);
  const pendingPrefillRef = useRef<ExpensePrefill | null>(null);

  const handleExpenseChanged = useCallback(() => {
    setRefreshKey((prev) => prev + 1);
    void onRefreshCategories();
  }, [onRefreshCategories]);

  const navigateToExpenseDetail = useCallback((expenseId: number) => {
    if (navigationRef.isReady()) {
      pendingExpenseIdRef.current = null;
      navigationRef.navigate('ExpenseDetail', { expenseId });
    } else {
      pendingExpenseIdRef.current = expenseId;
    }
  }, []);

  const navigateToAddExpense = useCallback((prefill: ExpensePrefill) => {
    if (navigationRef.isReady()) {
      pendingPrefillRef.current = null;
      navigationRef.navigate('AddExpense', { prefill });
    } else {
      pendingPrefillRef.current = prefill;
    }
  }, []);

  // Auto-saves a verified bank debit SMS and fires a local push notification
  // whose tap opens the created expense directly for review/editing.
  const autoAddParsedExpense = useCallback(
    async (parsed: ParsedBankExpense): Promise<number | null> => {
      if (!user || !household || !parsed.amount) {
        return null;
      }
      if (parsed.refId && handledRefIdsRef.current.has(parsed.refId)) {
        showAlert(
          'Duplicate SMS Skipped',
          `Transaction ref ${parsed.refId} was already auto-added.`
        );
        return null;
      }

      const enableContributors = household.enable_contributors !== false;
      const fallbackDesc = parsed.isRefund ? 'Bank Refund' : 'Bank Expense';
      const payload = {
        householdId: household.id,
        amount: parsed.amount,
        description: parsed.description || fallbackDesc,
        date: parsed.date,
        categoryId: parsed.categoryId,
        ...(enableContributors
          ? { contributors: [{ user_id: user.id, amount: parsed.amount }] }
          : {}),
      };

      const created = await expensesApi.create(payload);
      if (parsed.refId) {
        handledRefIdsRef.current.add(parsed.refId);
      }
      handleExpenseChanged();

      await sendAutoAddedExpenseNotification({
        expenseId: created.id,
        description: created.description || parsed.description,
        amount: Number(created.amount ?? parsed.amount),
        categoryName: created.category_name ?? parsed.suggestedCategoryName,
      });

      return created.id;
    },
    [user, household, handleExpenseChanged]
  );

  // Listen for taps on auto-added expense push notifications (cold-start & warm)
  useEffect(() => {
    if (!user || !household) {
      return;
    }
    return subscribeToExpenseNotificationTaps((expenseId) => {
      navigateToExpenseDetail(expenseId);
    });
  }, [user, household, navigateToExpenseDetail]);

  // Handle incoming iOS Apple Shortcuts / Android NotificationListener deep links
  // e.g. expensetracker://add-from-sms?sender=JD-HDFCBK-S&text=Sent%20Rs.500%20to%20Zepto
  const handleIncomingSmsUrl = useCallback(
    async (url: string | null) => {
      if (!isSmsUrl(url) || !url) {
        return;
      }

      // If logged out, without a household, or categories haven't loaded yet,
      // save the SMS link so it is processed as soon as everything is ready.
      if (!user || !household || categories.length === 0) {
        try {
          await AsyncStorage.setItem(PENDING_SMS_URL_KEY, url);
        } catch {
          // Ignore storage write errors
        }
        return;
      }

      if (lastHandledSmsUrlRef.current === url) {
        return;
      }
      lastHandledSmsUrlRef.current = url;
      try {
        await AsyncStorage.removeItem(PENDING_SMS_URL_KEY);
      } catch {
        // Ignore cleanup errors
      }

      // Support both query params (?sender=&text=) and privacy-preserving web hash
      // fragments (#sender=&text= — never sent to Vercel or any HTTP server!)
      let text = '';
      let sender: string | null = null;
      let forceReview = false;

      if (url.includes('#')) {
        const hashPart = url.slice(url.indexOf('#') + 1);
        const hashParams = new URLSearchParams(hashPart);
        const hText = hashParams.get('text');
        const hSender = hashParams.get('sender');
        const hMode = hashParams.get('mode');
        if (hText !== null) text = hText;
        if (hSender !== null) sender = hSender;
        if (hMode && hMode.toLowerCase() === 'review') forceReview = true;
      }

      if (!text) {
        const parsedUrl = Linking.parse(url);
        const rawText = parsedUrl.queryParams?.text;
        const rawSender = parsedUrl.queryParams?.sender;
        const rawMode = parsedUrl.queryParams?.mode;
        text = typeof rawText === 'string' ? rawText : '';
        sender = typeof rawSender === 'string' ? rawSender : sender;
        forceReview =
          forceReview ||
          (typeof rawMode === 'string' && rawMode.toLowerCase() === 'review');
      }

      const parsed = parseBankNotification(text, categories, sender);

      const isBookable =
        parsed.isTransaction &&
        (parsed.isDebit || parsed.isRefund) &&
        parsed.amount !== null &&
        parsed.amount !== 0;

      if (!isBookable) {
        showAlert(
          parsed.senderTrust === 'UNTRUSTED'
            ? 'Blocked Untrusted Sender'
            : 'Notification Ignored',
          parsed.reason || 'Could not detect a debit or refund transaction in this message.'
        );
        return;
      }

      // Only auto-add when Layer 0 verified a BANK DLT sender header
      if (parsed.canAutoBook && !forceReview) {
        try {
          const createdId = await autoAddParsedExpense(parsed);
          if (createdId !== null) {
            navigateToExpenseDetail(createdId);
          }
          return;
        } catch {
          // Offline or server error — fall back to prefilled AddExpense so nothing is lost
          showAlert(
            'Saved as Draft',
            'Could not auto-add right now. Please review and save the expense.'
          );
        }
      }

      navigateToAddExpense(toExpensePrefill(parsed));
    },
    [
      user,
      household,
      categories,
      autoAddParsedExpense,
      navigateToExpenseDetail,
      navigateToAddExpense,
    ]
  );

  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const checkWebUrl = () => {
        const candidateUrl =
          initialWebSmsUrl ||
          (isSmsUrl(window.location.href) ? window.location.href : null);
        if (candidateUrl) {
          initialWebSmsUrl = null;
          if (isSmsUrl(window.location.href) && (window.location.hash || window.location.search)) {
            window.history.replaceState({}, '', '/');
          }
          void handleIncomingSmsUrl(candidateUrl);
        }
      };
      checkWebUrl();
      window.addEventListener('hashchange', checkWebUrl);
      return () => {
        window.removeEventListener('hashchange', checkWebUrl);
      };
    }

    Linking.getInitialURL()
      .then((initialUrl) => void handleIncomingSmsUrl(initialUrl))
      .catch(() => {});

    const subscription = Linking.addEventListener('url', ({ url }) => {
      void handleIncomingSmsUrl(url);
    });

    return () => {
      subscription.remove();
    };
  }, [handleIncomingSmsUrl]);

  // Replay any SMS link that arrived while logged out or before categories loaded
  useEffect(() => {
    if (!user || !household || categories.length === 0) {
      return;
    }
    AsyncStorage.getItem(PENDING_SMS_URL_KEY)
      .then((pendingUrl) => {
        if (pendingUrl) {
          void handleIncomingSmsUrl(pendingUrl);
        }
      })
      .catch(() => {});
  }, [user, household, categories.length, handleIncomingSmsUrl]);

  return (
    <NavigationContainer
      ref={navigationRef}
      linking={linkingConfig}
      onReady={() => {
        if (pendingPrefillRef.current !== null && user && household) {
          const prefill = pendingPrefillRef.current;
          pendingPrefillRef.current = null;
          navigationRef.navigate('AddExpense', { prefill });
          return;
        }
        if (pendingExpenseIdRef.current !== null && user && household) {
          const targetId = pendingExpenseIdRef.current;
          pendingExpenseIdRef.current = null;
          navigationRef.navigate('ExpenseDetail', { expenseId: targetId });
        }
      }}
    >
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: '#111827' },
          headerTintColor: '#f8fafc',
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
        }}
      >
        {!user ? (
          <Stack.Screen name="Login" options={{ headerShown: false }}>
            {() => <LoginScreen onTokenReceived={onTokenReceived} />}
          </Stack.Screen>
        ) : !household ? (
          <Stack.Screen name="MainTabs" options={{ headerShown: false }}>
            {() => (
              <HouseholdOnboardingScreen
                user={user}
                onHouseholdReady={onHouseholdReady}
                onLogout={onLogout}
              />
            )}
          </Stack.Screen>
        ) : (
          <>
            <Stack.Screen name="MainTabs" options={{ headerShown: false }}>
              {({ navigation }) => (
                <Tab.Navigator
                  screenOptions={{
                    headerShown: false,
                    tabBarActiveTintColor: '#818cf8',
                    tabBarInactiveTintColor: '#94a3b8',
                    tabBarStyle: {
                      ...styles.tabBar,
                      paddingBottom: tabBottomPadding,
                      height: 58 + tabBottomPadding,
                    },
                    tabBarLabelStyle: styles.tabLabel,
                  }}
                >
                  <Tab.Screen
                    name="Dashboard"
                    options={{
                      title: 'Dashboard',
                      tabBarIcon: renderTabIcon('📊'),
                    }}
                  >
                    {() => (
                      <DashboardScreen
                        user={user}
                        household={household}
                        onOpenProfile={() => navigation.navigate('Profile')}
                        onOpenBudgets={() => navigation.navigate('Categories')}
                        onOpenExpense={(expenseId) =>
                          navigation.navigate('ExpenseDetail', { expenseId })
                        }
                        onEditExpense={(expense) =>
                          navigation.navigate('AddExpense', { expense })
                        }
                        onExpenseDeleted={handleExpenseChanged}
                        onAddExpense={() => navigation.navigate('AddExpense')}
                        refreshKey={refreshKey}
                      />
                    )}
                  </Tab.Screen>

                  <Tab.Screen
                    name="Expenses"
                    options={{
                      title: 'Expenses',
                      tabBarIcon: renderTabIcon('🧾'),
                    }}
                  >
                    {() => (
                      <ExpensesScreen
                        household={household}
                        onOpenExpense={(expenseId) =>
                          navigation.navigate('ExpenseDetail', { expenseId })
                        }
                        onEditExpense={(expense) =>
                          navigation.navigate('AddExpense', { expense })
                        }
                        onExpenseDeleted={handleExpenseChanged}
                        onAddExpense={() => navigation.navigate('AddExpense')}
                        refreshKey={refreshKey}
                      />
                    )}
                  </Tab.Screen>

                  <Tab.Screen
                    name="Stats"
                    options={{
                      title: 'Stats',
                      tabBarIcon: renderTabIcon('📈'),
                    }}
                  >
                    {() => (
                      <StatsScreen
                        household={household}
                        refreshKey={refreshKey}
                      />
                    )}
                  </Tab.Screen>

                  <Tab.Screen
                    name="Categories"
                    options={{
                      title: 'Budget',
                      tabBarIcon: renderTabIcon('💰'),
                    }}
                    listeners={{
                      focus: () => {
                        void onRefreshCategories();
                      },
                    }}
                  >
                    {() => (
                      <CategoriesScreen
                        household={household}
                        categories={categories}
                        onRefresh={onRefreshCategories}
                      />
                    )}
                  </Tab.Screen>

                  <Tab.Screen
                    name="Households"
                    options={{
                      title: 'Households',
                      tabBarIcon: renderTabIcon('🏠'),
                    }}
                    listeners={{
                      focus: () => {
                        void onEnsureMembersLoaded();
                      },
                    }}
                  >
                    {() => (
                      <HouseholdsScreen
                        households={households}
                        activeHouseholdId={activeHouseholdId}
                        currentUserId={user.id}
                        onSelectHousehold={onSelectHousehold}
                        onRefresh={onRefreshHouseholds}
                      />
                    )}
                  </Tab.Screen>
                </Tab.Navigator>
              )}
            </Stack.Screen>

            <Stack.Screen
              name="Profile"
              options={({ navigation }) => ({
                title: 'Profile',
                headerLeft: () =>
                  renderHeaderBackButton(() => {
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else {
                      navigation.navigate('MainTabs', { screen: 'Dashboard' });
                    }
                  }),
              })}
            >
              {({ navigation }) => (
                <ProfileScreen
                  user={user}
                  household={household}
                  onOpenAutomation={() => navigation.navigate('Automation')}
                  onRefresh={onRefreshHouseholds}
                  onLogout={onLogout}
                />
              )}
            </Stack.Screen>

            <Stack.Screen
              name="Automation"
              options={({ navigation }) => ({
                title: 'Expense Automation',
                headerLeft: () =>
                  renderHeaderBackButton(() => {
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else {
                      navigation.navigate('Profile');
                    }
                  }),
              })}
            >
              {({ navigation }) => (
                <AutomationScreen
                  household={household}
                  categories={categories}
                  onUseParsedExpense={(prefill) =>
                    navigation.navigate('AddExpense', { prefill })
                  }
                  onAutoAddExpense={autoAddParsedExpense}
                  onRefresh={onRefreshCategories}
                />
              )}
            </Stack.Screen>

            <Stack.Screen
              name="AddExpense"
              options={({ navigation, route }) => ({
                title: route.params?.expense ? 'Edit Expense' : 'Add Expense',
                headerLeft: () =>
                  renderHeaderBackButton(() => {
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else {
                      navigation.navigate('MainTabs', { screen: 'Expenses' });
                    }
                  }),
              })}
              listeners={{
                focus: () => {
                  void onEnsureMembersLoaded();
                  void onEnsureCategoriesLoaded();
                },
              }}
            >
              {({ navigation, route }) =>
                household ? (
                  <AddExpenseScreen
                    household={household}
                    categories={categories}
                    currentUserId={user.id}
                    initialExpense={route.params?.expense}
                    prefill={route.params?.prefill}
                    onEnsureCategoriesLoaded={onEnsureCategoriesLoaded}
                    onEnsureMembersLoaded={onEnsureMembersLoaded}
                    onCategoryCreated={() => void onRefreshCategories()}
                    onSaved={() => {
                      handleExpenseChanged();
                      if (navigation.canGoBack()) {
                        navigation.goBack();
                      } else {
                        navigation.navigate('MainTabs', { screen: 'Expenses' });
                      }
                    }}
                  />
                ) : (
                  <View style={styles.emptyFallback}>
                    <Text style={styles.emptyFallbackText}>
                      Select or create a household before adding expenses.
                    </Text>
                  </View>
                )
              }
            </Stack.Screen>

            <Stack.Screen
              name="ExpenseDetail"
              options={({ navigation }) => ({
                title: 'Expense Detail',
                headerLeft: () =>
                  renderHeaderBackButton(() => {
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else {
                      navigation.navigate('MainTabs', { screen: 'Expenses' });
                    }
                  }),
              })}
              listeners={{
                focus: () => {
                  void onEnsureMembersLoaded();
                },
              }}
            >
              {({ navigation, route }) => (
                <ExpenseDetailScreen
                  expenseId={route.params.expenseId}
                  household={household}
                  refreshKey={refreshKey}
                  onEdit={(expense) =>
                    navigation.navigate('AddExpense', { expense })
                  }
                  onDeleted={() => {
                    handleExpenseChanged();
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else {
                      navigation.navigate('MainTabs', { screen: 'Expenses' });
                    }
                  }}
                />
              )}
            </Stack.Screen>
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: '#111827',
    borderTopColor: '#1e293b',
    borderTopWidth: 1,
    paddingTop: 6,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  tabIcon: {
    fontSize: 18,
    opacity: 0.65,
  },
  tabIconFocused: {
    opacity: 1,
  },
  headerBackButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginRight: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerBackIcon: {
    fontSize: 22,
    fontWeight: '600',
    color: '#f8fafc',
    lineHeight: 24,
  },
  emptyFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#0b1120',
  },
  emptyFallbackText: {
    fontSize: 15,
    color: '#94a3b8',
    textAlign: 'center',
  },
});
