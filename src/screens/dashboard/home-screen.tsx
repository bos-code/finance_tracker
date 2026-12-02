import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { AccountManagerSheet } from "@/components/finance/account-manager-sheet";
import { ReminderSettingsSheet } from "@/components/finance/reminder-settings-sheet";
import { TodaySummaryCard } from "@/components/finance/today-summary-card";
import { TransactionDetailSheet } from "@/components/finance/transaction-detail-sheet";
import { CategoryEditor } from "@/components/ui/category-editor";
import { CustomCalendar } from "@/components/ui/custom-calendar";
import { SaveFeedback } from "@/components/ui/save-feedback";
import { Screen } from "@/components/ui/screen";
import { UnifiedNumpad } from "@/components/ui/unified-numpad";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { resolveCategory } from "@/constants/categories";
import { formatTransactionSourceLabel } from "@/contracts/backend";
import { useOffline } from "@/context/offline-context";
import { formatReceiptSize } from "@/features/attachments/file-validation";
import type { StagedReceiptAttachment } from "@/features/transactions/offline-queue";
import { useAuth } from "@/hooks/use-auth";
import { useReminders } from "@/hooks/use-reminders";
import { useUploadTransactionAttachment } from "@/hooks/use-attachments";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  useCreateTransaction,
  useTransactions,
} from "@/hooks/use-transactions";
import { ROUTES } from "@/navigation/route-names";
import {
  cleanupStagedReceipt,
  pickReceiptFile,
  stageReceiptForOfflineUpload,
  type PreparedReceiptFile,
} from "@/services/attachments/receipt-file-service";
import type { ReceiptUploadProgress } from "@/services/supabase/attachment-service";
import {
  calcMonthSummary,
  partitionTransactionsForReporting,
  type Transaction,
} from "@/services/supabase/transaction-service";
import { useAppStore } from "@/store/use-app-store";
import { withAlpha } from "@/theme/colors";
import { toLocalDateString } from "@/utils/date";
import {
  displayCurrencyForCode,
  formatMoney,
  multiplyByExchangeRate,
} from "@/utils/money";
import { parseAmountInput, validateExchangeRate } from "@/utils/validators";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { type ComponentRef, useCallback, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PixelRatio,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type TransactionType = "Expenditure" | "Revenue";
type DrawerType = "none" | "amount" | "date" | "note" | "category";

const TYPE_OPTIONS: {
  label: string;
  value: TransactionType;
}[] = [
  { label: "Outflow", value: "Expenditure" },
  { label: "Income", value: "Revenue" },
];

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function SectionHeading({
  action,
  label,
  onAction,
}: {
  action?: string;
  label: string;
  onAction?: () => void;
}) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{label}</Text>
      {action != null && action.length > 0 && onAction != null ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={onAction}
          style={({ pressed }) => ({ opacity: pressed ? 0.58 : 1 })}>
          <Text style={styles.sectionAction}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Metric({
  amount,
  label,
  stacked,
  tone,
}: {
  amount: string;
  label: string;
  stacked: boolean;
  tone: "income" | "expense";
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={[styles.metric, stacked ? styles.metricStacked : null]}>
      <View style={styles.metricLabelRow}>
        <View
          style={[
            styles.metricSignal,
            {
              backgroundColor:
                tone === "income" ? palette.income : palette.expense,
            },
          ]}
        />
        <Text style={styles.metricLabel}>{label}</Text>
      </View>
      <Text
        adjustsFontSizeToFit={!stacked}
        minimumFontScale={0.75}
        numberOfLines={stacked ? undefined : 1}
        style={styles.metricValue}>
        {amount}
      </Text>
    </View>
  );
}

export function HomeScreen() {
  const { fontScale: appFontScale, isDark, palette } = useTheme();
  const styles = useStyles(createStyles);
  const { user } = useAuth();
  const osFontScale = PixelRatio.getFontScale();
  const effectiveFontScale = Math.max(osFontScale, appFontScale);
  const isLargeFontScale = effectiveFontScale >= 1.45;
  const isHighOsScale = osFontScale >= 1.45;
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const composerSectionYRef = useRef(0);
  const currency = useAppStore((state) => state.currency);
  const {
    accounts,
    activeAccount,
    categoriesById,
    categoriesForType,
    errorCode: workspaceError,
    isLoading: workspaceLoading,
    refresh: refreshWorkspace,
    saveWorkspaceCategories,
    workspace,
  } = useWorkspace();
  const {
    conflictCount,
    failedCount,
    isOnline,
    pendingCount,
    refreshPendingCount,
    retryFailed,
  } = useOffline();
  const insets = useSafeAreaInsets();
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const {
    data: transactions = [],
    isError: transactionsFailed,
    isLoading: transactionsLoading,
    refetch: refetchTransactions,
  } = useTransactions(year, month);
  const { mutateAsync: createTx, isPending: isSubmitting } =
    useCreateTransaction();
  const receiptUpload = useUploadTransactionAttachment();

  const [type, setType] = useState<TransactionType>("Expenditure");
  const activeCategories = useMemo(
    () => categoriesForType(type),
    [categoriesForType, type],
  );
  const editableCategories = useMemo(
    () => categoriesForType(type, { includeArchived: true }),
    [categoriesForType, type],
  );
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [exchangeRateInput, setExchangeRateInput] = useState("");
  const [categoryId, setCategoryId] = useState(
    () => activeCategories[0]?.id ?? "uncategorized",
  );
  const [date, setDate] = useState(new Date());
  const [pendingReceipt, setPendingReceipt] =
    useState<PreparedReceiptFile | null>(null);
  const [receiptProgress, setReceiptProgress] =
    useState<ReceiptUploadProgress | null>(null);
  const [activeDrawer, setActiveDrawer] = useState<DrawerType>("none");
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [reminderSheetOpen, setReminderSheetOpen] = useState(false);
  const reminders = useReminders();
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);
  const [feedback, setFeedback] = useState<{
    visible: boolean;
    type: "success" | "error";
    title?: string;
    message: string;
  }>({ visible: false, type: "success", message: "" });

  const baseCurrencyCode = workspace?.default_currency ?? currency.code;
  const entryCurrencyCode = activeAccount?.currency_code ?? baseCurrencyCode;
  const entryCurrency = useMemo(
    () => displayCurrencyForCode(entryCurrencyCode),
    [entryCurrencyCode],
  );
  const needsManualExchangeRate = entryCurrencyCode !== baseCurrencyCode;

  const selectedCategory =
    activeCategories.find((category) => category.id === categoryId) ??
    activeCategories[0];
  const resolvedCategoryId = selectedCategory?.id ?? categoryId;
  const reporting = useMemo(
    () => partitionTransactionsForReporting(transactions, currency.code),
    [currency.code, transactions],
  );
  const summary = useMemo(
    () => calcMonthSummary(reporting.confirmed),
    [reporting.confirmed],
  );
  const recentTransactions = useMemo(
    () =>
      [...transactions]
        .sort((first, second) =>
          `${second.transaction_date}-${second.created_at}`.localeCompare(
            `${first.transaction_date}-${first.created_at}`,
          ),
        )
        .slice(0, 4),
    [transactions],
  );
  const firstName = user?.fullName?.trim().split(/\s+/)[0] || "there";
  const monthLabel = now.toLocaleDateString("en-US", { month: "long" });

  const closeDrawer = () => setActiveDrawer("none");
  const openDrawer = (drawer: DrawerType) => {
    Keyboard.dismiss();
    setActiveDrawer(drawer);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };
  const jumpToComposer = () => {
    scrollViewRef.current?.scrollTo({
      y: Math.max(0, composerSectionYRef.current - 12),
      animated: true,
    });
    openDrawer("amount");
  };
  const closeFeedback = () => {
    setFeedback((current) => ({ ...current, visible: false }));
  };

  const switchType = (nextType: TransactionType) => {
    setType(nextType);
    const categories = categoriesForType(nextType);
    setCategoryId(categories[0]?.id ?? "uncategorized");
    void Haptics.selectionAsync();
  };

  const formatSaveError = useCallback((error: unknown) => {
    if (!error) return "The transaction could not be saved.";
    if (typeof error === "string") return error;
    if (typeof error === "object") {
      const candidate = error as {
        message?: string;
        error_description?: string;
      };
      return (
        candidate.message ??
        candidate.error_description ??
        "The transaction could not be saved."
      );
    }
    return "The transaction could not be saved.";
  }, []);

  const chooseReceipt = async () => {
    try {
      const file = await pickReceiptFile();
      if (file) setPendingReceipt(file);
    } catch (error) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Receipt not selected",
        message:
          error instanceof Error
            ? error.message
            : "Choose a PDF, JPEG, PNG, or WebP receipt up to 10 MB.",
      });
    }
  };

  const handleSave = async () => {
    if (!user) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Sign in required",
        message: "Sign in before recording a transaction.",
      });
      return;
    }

    if (!workspace || !activeAccount) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Workspace not ready",
        message:
          workspaceError === "NETWORK_UNAVAILABLE"
            ? "Connect once to restore your personal workspace on this device."
            : "Your personal workspace and Cash account are still being prepared.",
      });
      return;
    }

    const parsedAmount = parseAmountInput(amount);
    if (!parsedAmount.ok) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Check the amount",
        message: parsedAmount.message,
      });
      return;
    }
    const rawAmount = parsedAmount.value;

    if (!resolvedCategoryId || !selectedCategory) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Choose a category",
        message: "Every ledger entry needs a category.",
      });
      return;
    }

    const rateValidation = validateExchangeRate({
      baseCurrencyCode: workspace.default_currency,
      currencyCode: activeAccount.currency_code,
      exchangeRate: exchangeRateInput,
    });
    if (!rateValidation.ok) {
      setFeedback({
        visible: true,
        type: "error",
        title: "Check exchange rate",
        message: rateValidation.message,
      });
      return;
    }

    let stagedAttachment: StagedReceiptAttachment | undefined;
    try {
      closeDrawer();
      if (pendingReceipt) {
        stagedAttachment = await stageReceiptForOfflineUpload(
          `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          pendingReceipt,
        );
      }

      const savedTransaction = await createTx({
        data: {
          user_id: user.uid,
          workspace_id: workspace.id,
          account_id: activeAccount.id,
          type,
          amount: rawAmount,
          note: note.trim(),
          category_id: resolvedCategoryId,
          transaction_date: toLocalDateString(date),
          currency_code: activeAccount.currency_code,
          base_currency_code: workspace.default_currency,
          exchange_rate: rateValidation.value,
        },
        pendingAttachment: stagedAttachment,
      });
      await refreshPendingCount();

      const savedLocally = savedTransaction.sync_state !== "synced";
      let receiptMessage = "";
      if (pendingReceipt && !savedLocally && isOnline) {
        try {
          await receiptUpload.mutateAsync({
            file: pendingReceipt,
            onProgress: setReceiptProgress,
            ownerUserId: user.uid,
            transaction: savedTransaction,
            workspaceId: workspace.id,
          });
          if (stagedAttachment) {
            cleanupStagedReceipt(stagedAttachment.localUri);
          }
          receiptMessage = " Its receipt is stored in the private vault.";
        } catch {
          if (stagedAttachment) {
            cleanupStagedReceipt(stagedAttachment.localUri);
          }
          receiptMessage =
            " The entry is safe, but the receipt upload needs review in Ledger.";
        }
      } else if (pendingReceipt) {
        receiptMessage =
          " Its receipt is staged on this device and will upload automatically once synced.";
      }
      setFeedback({
        visible: true,
        type: "success",
        title: type === "Revenue" ? "Income recorded" : "Outflow recorded",
        message:
          isOnline && !savedLocally
            ? `The entry is now in your ledger.${receiptMessage}`
            : `Saved on this device. It will sync when you reconnect.${receiptMessage}`,
      });
      setAmount("");
      setNote("");
      setExchangeRateInput("");
      setDate(new Date());
      setPendingReceipt(null);
      setReceiptProgress(null);
    } catch (error) {
      if (stagedAttachment) {
        cleanupStagedReceipt(stagedAttachment.localUri);
      }
      setFeedback({
        visible: true,
        type: "error",
        title: "Save failed",
        message: formatSaveError(error),
      });
    }
  };

  const viewTransactions = () => {
    setFeedback((current) => ({ ...current, visible: false }));
    router.push(ROUTES.TABS_CALENDAR as never);
  };

  const workspaceUnavailable =
    !workspace && (workspaceLoading || Boolean(workspaceError));
  const workspaceErrorMessage =
    workspaceError === "PERMISSION_DENIED"
      ? "Permission denied while opening your workspace. Tap to retry."
      : workspaceError === "NETWORK_UNAVAILABLE"
        ? "Connect once to load your workspace on this device. Tap to retry."
        : workspaceError === "AUTHENTICATION_REQUIRED"
          ? "Sign in required to load your workspace. Tap to retry."
          : "Could not load your workspace. Tap to retry.";

  const parsedAmountPreview = parseAmountInput(amount);
  const parsedRatePreview = needsManualExchangeRate
    ? validateExchangeRate({
        baseCurrencyCode,
        currencyCode: entryCurrencyCode,
        exchangeRate: exchangeRateInput,
      })
    : null;
  const convertedPreview =
    needsManualExchangeRate &&
    parsedAmountPreview.ok &&
    parsedRatePreview?.ok
      ? multiplyByExchangeRate(
          parsedAmountPreview.value,
          parsedRatePreview.value,
        )
      : null;

  const syncActionable = conflictCount > 0 || failedCount > 0;
  const syncIconColor =
    conflictCount > 0
      ? palette.expense
      : failedCount > 0 || pendingCount > 0
        ? palette.warning
        : palette.textQuiet;
  const syncIconName =
    conflictCount > 0
      ? "alert-octagon-outline"
      : failedCount > 0
        ? "cloud-alert-outline"
        : pendingCount > 0
          ? "cloud-sync-outline"
          : "check-circle-outline";
  const syncLabel =
    conflictCount > 0
      ? `${conflictCount} ${conflictCount === 1 ? "entry needs" : "entries need"} review · Open ledger`
      : failedCount > 0
        ? `${failedCount} ${failedCount === 1 ? "entry" : "entries"} could not sync · ${isOnline ? "Tap to retry" : "Open ledger"}`
        : pendingCount > 0
          ? `${pendingCount} ${pendingCount === 1 ? "entry" : "entries"} waiting to sync`
          : "Ledger is current";

  return (
    <Screen backgroundColor={palette.canvas} className="px-0">
      <SignalThreads intensity="quiet" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.fill}>
        <ScrollView
          ref={scrollViewRef}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: 116 + insets.bottom },
          ]}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <View style={styles.brandMark}>
              <MaterialCommunityIcons
                color={palette.action}
                name="wallet-outline"
                size={21}
              />
            </View>
            <View style={styles.headerCopy}>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                numberOfLines={1}
                style={styles.homeTitle}>
                {getGreeting()}, {firstName}
              </Text>
              <Text numberOfLines={1} style={styles.greeting}>
                {workspace?.name ? `${workspace.name} workspace` : "Personal workspace"}
              </Text>
            </View>
            <View
              accessibilityLabel={isOnline ? "All systems online" : "Offline"}
              accessibilityRole="text"
              style={styles.networkStatus}>
              <View
                style={[
                  styles.networkDot,
                  {
                    backgroundColor: isOnline
                      ? palette.income
                      : palette.warning,
                  },
                ]}
              />
              <Text style={styles.networkText}>
                {isOnline ? "LIVE" : "LOCAL"}
              </Text>
            </View>
          </View>

          <View style={styles.hero}>
            <View style={styles.heroTopline}>
              <Text style={styles.heroLabel}>Net movement</Text>
              <View style={styles.heroPeriodPill}>
                <Text style={styles.heroCode}>
                  {monthLabel} · {currency.code}
                </Text>
              </View>
            </View>
            <Text
              accessibilityLabel={
                workspaceUnavailable
                  ? workspaceLoading
                    ? "Loading net movement"
                    : "Net movement unavailable"
                  : `Net movement ${formatMoney(summary.remaining, currency)}`
              }
              adjustsFontSizeToFit={!isHighOsScale}
              minimumFontScale={0.55}
              numberOfLines={isHighOsScale ? undefined : 1}
              style={styles.balance}>
              {workspaceUnavailable
                ? "—"
                : formatMoney(summary.remaining, currency)}
            </Text>
            <Text style={styles.balanceCaption}>
              Income minus outflow for confirmed {currency.code}-base entries this month
            </Text>

            <View
              style={[
                styles.metricsList,
                isLargeFontScale ? styles.metricsListStacked : null,
              ]}>
              <Metric
                amount={
                  workspaceUnavailable
                    ? "—"
                    : formatMoney(summary.totalRevenue, currency)
                }
                label="INCOME"
                stacked={isLargeFontScale}
                tone="income"
              />
              <Metric
                amount={
                  workspaceUnavailable
                    ? "—"
                    : formatMoney(summary.totalExpenditure, currency)
                }
                label="OUTFLOW"
                stacked={isLargeFontScale}
                tone="expense"
              />
            </View>

            {reporting.excludedCurrencyCount > 0 ||
            reporting.unsyncedLocalCount > 0 ? (
              <View accessibilityRole="alert" style={styles.reportingNotice}>
                <MaterialCommunityIcons
                  color={palette.warning}
                  name="alert-circle-outline"
                  size={15}
                />
                <Text style={styles.reportingNoticeText}>
                  {[
                    reporting.excludedCurrencyCount > 0
                      ? `${reporting.excludedCurrencyCount} ${reporting.excludedCurrencyCount === 1 ? "entry" : "entries"} in ${reporting.excludedCurrencies.join(", ")} excluded from ${currency.code} net movement.`
                      : null,
                    reporting.unsyncedLocalCount > 0
                      ? `${reporting.unsyncedLocalCount} unsynced local ${reporting.unsyncedLocalCount === 1 ? "entry" : "entries"} excluded until synced.`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </Text>
              </View>
            ) : null}
          </View>

          {accounts.length > 0 ? (
            <ScrollView
              contentContainerStyle={styles.accountsStrip}
              horizontal
              showsHorizontalScrollIndicator={false}>
              {accounts.map((account) => {
                const isActiveAccount = account.id === activeAccount?.id;
                return (
                  <Pressable
                    accessibilityHint="Manage workspace accounts"
                    accessibilityRole="button"
                    key={account.id}
                    onPress={() => setAccountSheetOpen(true)}
                    style={({ pressed }) => [
                      styles.accountChip,
                      isActiveAccount ? styles.accountChipActive : null,
                      { opacity: pressed ? 0.68 : 1 },
                    ]}>
                    <MaterialCommunityIcons
                      color={isActiveAccount ? palette.action : palette.textMuted}
                      name="bank-outline"
                      size={15}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.accountChipName,
                        isActiveAccount ? styles.accountChipNameActive : null,
                      ]}>
                      {account.name}
                    </Text>
                    <Text style={styles.accountChipCode}>
                      {account.currency_code}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                accessibilityLabel="Manage accounts"
                accessibilityRole="button"
                onPress={() => setAccountSheetOpen(true)}
                style={({ pressed }) => [
                  styles.accountAddChip,
                  { opacity: pressed ? 0.68 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.textMuted}
                  name="plus"
                  size={15}
                />
                <Text style={styles.accountAddText}>Accounts</Text>
              </Pressable>
            </ScrollView>
          ) : null}

          <TodaySummaryCard
            loading={transactionsLoading}
            onPressOpenReminders={() => setReminderSheetOpen(true)}
            onPressRecord={jumpToComposer}
            remindersEnabled={reminders.preferences.enabled}
            summary={reminders.todaySummary}
          />

          <Pressable
            accessibilityHint="Jumps to the transaction composer and opens the number pad"
            accessibilityLabel="Record transaction"
            accessibilityRole="button"
            onPress={jumpToComposer}
            style={({ pressed }) => [
              styles.primaryCta,
              { opacity: pressed ? 0.82 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.onAction}
              name="plus"
              size={20}
            />
            <Text style={styles.primaryCtaText}>Record transaction</Text>
          </Pressable>

          {syncActionable ? (
            <Pressable
              accessibilityRole="button"
              onPress={
                conflictCount > 0 || !isOnline
                  ? viewTransactions
                  : () => void retryFailed()
              }
              style={({ pressed }) => [
                styles.syncLine,
                { opacity: pressed ? 0.64 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={syncIconColor}
                name={syncIconName}
                size={16}
              />
              <Text style={styles.syncText}>{syncLabel}</Text>
            </Pressable>
          ) : (
            <View style={styles.syncLine}>
              <MaterialCommunityIcons
                color={syncIconColor}
                name={syncIconName}
                size={16}
              />
              <Text style={styles.syncText}>{syncLabel}</Text>
            </View>
          )}

          <SectionHeading
            action="Open ledger"
            label="Recent movement"
            onAction={viewTransactions}
          />

          <View style={styles.ledger}>
            {!workspace && workspaceLoading ? (
              <View style={styles.stateRow}>
                <ActivityIndicator color={palette.textMuted} size="small" />
                <Text style={styles.stateText}>Preparing your workspace…</Text>
              </View>
            ) : !workspace && workspaceError ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void refreshWorkspace()}
                style={({ pressed }) => [
                  styles.stateRow,
                  { opacity: pressed ? 0.62 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.warning}
                  name="refresh"
                  size={18}
                />
                <Text style={styles.stateText}>{workspaceErrorMessage}</Text>
              </Pressable>
            ) : transactionsLoading ? (
              <View style={styles.stateRow}>
                <ActivityIndicator color={palette.textMuted} size="small" />
                <Text style={styles.stateText}>Reading your ledger…</Text>
              </View>
            ) : transactionsFailed ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void refetchTransactions()}
                style={({ pressed }) => [
                  styles.stateRow,
                  { opacity: pressed ? 0.62 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.warning}
                  name="refresh"
                  size={18}
                />
                <Text style={styles.stateText}>Could not read entries. Tap to retry.</Text>
              </Pressable>
            ) : recentTransactions.length === 0 ? (
              <View style={styles.emptyLedger}>
                <Text style={styles.emptyTitle}>Your ledger opens here.</Text>
                <Text style={styles.emptyBody}>
                  Record the first income or outflow below. Offline entries are
                  safe on this device until they can sync.
                </Text>
              </View>
            ) : (
              recentTransactions.map((transaction, index) => {
                const category = resolveCategory(
                  transaction.category_id,
                  categoriesById,
                );
                const isIncome = transaction.type === "Revenue";
                const transactionCurrency = displayCurrencyForCode(
                  transaction.currency_code,
                );
                const syncLabel = {
                  conflict: "CONFLICT",
                  failed: "FAILED",
                  local_only: "LOCAL",
                  queued: "QUEUED",
                  synced: "",
                  syncing: "SYNCING",
                }[transaction.sync_state];
                const sourceLabel = formatTransactionSourceLabel(
                  transaction.source,
                );
                const dateLabel = new Date(
                  `${transaction.transaction_date}T00:00:00`,
                ).toLocaleDateString("en-US", {
                  day: "numeric",
                  month: "short",
                });
                const formattedTxAmount = `${isIncome ? "+" : "−"}${formatMoney(transaction.amount, transactionCurrency)}`;

                return (
                  <Pressable
                    accessibilityHint="Opens transaction details"
                    accessibilityLabel={`${transaction.note || category.label}, ${sourceLabel}, ${formatMoney(transaction.amount, transactionCurrency)}`}
                    accessibilityRole="button"
                    key={transaction.id}
                    onPress={() => setSelectedTransaction(transaction)}
                    style={({ pressed }) => [
                      styles.ledgerRow,
                      isLargeFontScale ? styles.ledgerRowStacked : null,
                      index === recentTransactions.length - 1
                        ? styles.ledgerRowLast
                        : null,
                      { opacity: pressed ? 0.62 : 1 },
                    ]}>
                    <View
                      style={[
                        styles.transactionIcon,
                        {
                          backgroundColor: withAlpha(
                            isIncome ? palette.income : palette.action,
                            isDark ? 0.2 : 0.1,
                          ),
                        },
                      ]}>
                      <MaterialCommunityIcons
                        color={isIncome ? palette.income : palette.action}
                        name={(category.icon || "circle-outline") as never}
                        size={19}
                      />
                    </View>
                    <View style={styles.transactionCopy}>
                      <Text numberOfLines={2} style={styles.transactionName}>
                        {transaction.note || category.label}
                      </Text>
                      <View style={styles.transactionMetaRow}>
                        {transaction.source !== "mobile_app" ? (
                          <View style={styles.sourcePill}>
                            <Text style={styles.sourcePillText}>
                              {sourceLabel}
                            </Text>
                          </View>
                        ) : null}
                        <Text style={styles.transactionMeta}>
                          {category.label} · {dateLabel}
                          {syncLabel ? ` · ${syncLabel}` : ""}
                        </Text>
                      </View>
                      {isLargeFontScale ? (
                        <Text
                          style={[
                            styles.transactionAmount,
                            styles.transactionAmountStacked,
                            {
                              color: isIncome ? palette.income : palette.text,
                            },
                          ]}>
                          {formattedTxAmount}
                        </Text>
                      ) : null}
                    </View>
                    {!isLargeFontScale ? (
                      <Text
                        style={[
                          styles.transactionAmount,
                          {
                            color: isIncome ? palette.income : palette.text,
                          },
                        ]}>
                        {formattedTxAmount}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </View>

          <View
            onLayout={(event) => {
              composerSectionYRef.current = event.nativeEvent.layout.y;
            }}
            style={styles.captureSection}>
            <SectionHeading label="Record movement" />
            <View style={styles.composer}>
              <View style={styles.typeSwitch}>
                {TYPE_OPTIONS.map((option) => {
                  const selected = type === option.value;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={option.value}
                      onPress={() => switchType(option.value)}
                      style={({ pressed }) => [
                        styles.typeOption,
                        selected ? styles.typeOptionActive : null,
                        { opacity: pressed ? 0.62 : 1 },
                      ]}>
                      <Text
                        style={[
                          styles.typeLabel,
                          selected ? styles.typeLabelActive : null,
                        ]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                accessibilityHint="Opens the number pad"
                accessibilityLabel={`Amount, ${amount || "not entered"}`}
                accessibilityRole="button"
                onPress={() => openDrawer("amount")}
                style={({ pressed }) => [
                  styles.amountField,
                  activeDrawer === "amount" ? styles.amountFieldActive : null,
                  { opacity: pressed ? 0.72 : 1 },
                ]}>
                <Text style={styles.amountCurrency}>{entryCurrency.symbol}</Text>
                <Text
                  adjustsFontSizeToFit={!isHighOsScale}
                  minimumFontScale={0.55}
                  numberOfLines={isHighOsScale ? undefined : 1}
                  style={[
                    styles.amountInput,
                    !amount ? styles.amountPlaceholder : null,
                  ]}>
                  {amount || "0"}
                </Text>
                <MaterialCommunityIcons
                  color={
                    activeDrawer === "amount"
                      ? palette.action
                      : palette.textQuiet
                  }
                  name="dialpad"
                  size={19}
                />
              </Pressable>

              <View style={styles.detailsLedger}>
                <Pressable
                  accessibilityHint="Switch or manage accounts"
                  accessibilityRole="button"
                  onPress={() => setAccountSheetOpen(true)}
                  style={({ pressed }) => [
                    styles.detailRow,
                    { opacity: pressed ? 0.64 : 1 },
                  ]}>
                  {isLargeFontScale ? (
                    <View style={styles.detailStackedCopy}>
                      <Text style={styles.detailLabel}>ACCOUNT</Text>
                      <Text style={[styles.detailValue, styles.detailValueStacked]}>
                        {activeAccount
                          ? `${activeAccount.name} (${activeAccount.currency_code})`
                          : "Preparing…"}
                        {accounts.length > 1 ? ` · ${accounts.length} active` : ""}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.detailLabel}>ACCOUNT</Text>
                      <Text numberOfLines={1} style={styles.detailValue}>
                        {activeAccount
                          ? `${activeAccount.name} · ${activeAccount.currency_code}`
                          : "Preparing…"}
                      </Text>
                    </>
                  )}
                  <MaterialCommunityIcons
                    color={palette.textQuiet}
                    name="chevron-right"
                    size={18}
                  />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => openDrawer("date")}
                  style={({ pressed }) => [
                    styles.detailRow,
                    { opacity: pressed ? 0.64 : 1 },
                  ]}>
                  {isLargeFontScale ? (
                    <View style={styles.detailStackedCopy}>
                      <Text style={styles.detailLabel}>DATE</Text>
                      <Text style={[styles.detailValue, styles.detailValueStacked]}>
                        {date.toLocaleDateString("en-US", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.detailLabel}>DATE</Text>
                      <Text style={styles.detailValue}>
                        {date.toLocaleDateString("en-US", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </Text>
                    </>
                  )}
                  <MaterialCommunityIcons
                    color={palette.textQuiet}
                    name="chevron-right"
                    size={18}
                  />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  onPress={() => openDrawer("note")}
                  style={({ pressed }) => [
                    styles.detailRow,
                    { opacity: pressed ? 0.64 : 1 },
                  ]}>
                  {isLargeFontScale ? (
                    <View style={styles.detailStackedCopy}>
                      <Text style={styles.detailLabel}>NOTE</Text>
                      <Text
                        numberOfLines={2}
                        style={[styles.detailValue, styles.detailValueStacked]}>
                        {note || "Add context"}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.detailLabel}>NOTE</Text>
                      <Text numberOfLines={1} style={styles.detailValue}>
                        {note || "Add context"}
                      </Text>
                    </>
                  )}
                  <MaterialCommunityIcons
                    color={palette.textQuiet}
                    name="chevron-right"
                    size={18}
                  />
                </Pressable>

                <Pressable
                  accessibilityHint="Selects an optional private receipt"
                  accessibilityRole="button"
                  onPress={() => void chooseReceipt()}
                  style={({ pressed }) => [
                    styles.detailRow,
                    !needsManualExchangeRate ? styles.detailRowLast : null,
                    { opacity: pressed ? 0.64 : 1 },
                  ]}>
                  {isLargeFontScale ? (
                    <View style={styles.detailStackedCopy}>
                      <Text style={styles.detailLabel}>RECEIPT</Text>
                      <Text
                        numberOfLines={2}
                        style={[styles.detailValue, styles.detailValueStacked]}>
                        {pendingReceipt?.originalFilename ??
                          (isOnline
                            ? "Optional / private"
                            : "Optional / stages offline")}
                      </Text>
                    </View>
                  ) : (
                    <>
                      <Text style={styles.detailLabel}>RECEIPT</Text>
                      <Text numberOfLines={1} style={styles.detailValue}>
                        {pendingReceipt?.originalFilename ??
                          (isOnline
                            ? "Optional / private"
                            : "Stages offline until sync")}
                      </Text>
                    </>
                  )}
                  <MaterialCommunityIcons
                    color={palette.textQuiet}
                    name="paperclip"
                    size={18}
                  />
                </Pressable>

                {needsManualExchangeRate ? (
                  <View style={[styles.detailRow, styles.detailRowLast]}>
                    <View style={styles.rateCopy}>
                      <Text style={styles.detailLabel}>FX RATE</Text>
                      <Text style={styles.rateHint}>
                        {convertedPreview != null
                          ? `≈ ${formatMoney(convertedPreview, displayCurrencyForCode(baseCurrencyCode))}`
                          : `1 ${entryCurrencyCode} in ${baseCurrencyCode}`}
                      </Text>
                    </View>
                    <TextInput
                      accessibilityLabel={`Exchange rate from ${entryCurrencyCode} to ${baseCurrencyCode}`}
                      keyboardType="decimal-pad"
                      onChangeText={setExchangeRateInput}
                      placeholder="Required"
                      placeholderTextColor={palette.textQuiet}
                      selectionColor={palette.text}
                      style={styles.rateInput}
                      value={exchangeRateInput}
                    />
                  </View>
                ) : null}
              </View>

              {pendingReceipt ? (
                <View style={styles.receiptSelection}>
                  <View style={styles.receiptSignal} />
                  <MaterialCommunityIcons
                    color={palette.textMuted}
                    name={
                      pendingReceipt.mimeType === "application/pdf"
                        ? "file-pdf-box"
                        : "file-image-outline"
                    }
                    size={17}
                  />
                  <Text numberOfLines={1} style={styles.receiptSelectionText}>
                    {formatReceiptSize(pendingReceipt.size)}
                    {pendingReceipt.pageCount
                      ? ` · ${pendingReceipt.pageCount} ${pendingReceipt.pageCount === 1 ? "page" : "pages"}`
                      : ""}
                  </Text>
                  <Pressable
                    accessibilityLabel="Remove selected receipt"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setPendingReceipt(null)}>
                    <Text style={styles.receiptRemove}>CLEAR</Text>
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.categoryHeader}>
                <Text style={styles.detailLabel}>CATEGORY</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => openDrawer("category")}>
                  <Text style={styles.editLabel}>Edit</Text>
                </Pressable>
              </View>

              <ScrollView
                contentContainerStyle={styles.categoryList}
                horizontal
                showsHorizontalScrollIndicator={false}>
                {activeCategories.map((category) => {
                  const selected = category.id === resolvedCategoryId;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={category.id}
                      onPress={() => {
                        setCategoryId(category.id);
                        void Haptics.selectionAsync();
                      }}
                      style={({ pressed }) => [
                        styles.categoryChip,
                        selected ? styles.categoryChipActive : null,
                        { opacity: pressed ? 0.64 : 1 },
                      ]}>
                      <View
                        style={[
                          styles.categoryDot,
                          { backgroundColor: category.color },
                        ]}
                      />
                      <MaterialCommunityIcons
                        color={selected ? palette.action : palette.textMuted}
                        name={category.icon as never}
                        size={17}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.categoryLabel,
                          selected ? styles.categoryLabelActive : null,
                        ]}>
                        {category.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {receiptProgress ? (
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{
                    max: 100,
                    min: 0,
                    now: Math.round(receiptProgress.fraction * 100),
                    text: receiptProgress.label,
                  }}
                  style={styles.receiptProgress}>
                  <View style={styles.receiptProgressTrack}>
                    <View
                      style={[
                        styles.receiptProgressFill,
                        {
                          width: `${Math.round(receiptProgress.fraction * 100)}%`,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.receiptProgressText}>
                    {receiptProgress.label}
                  </Text>
                </View>
              ) : null}

              <Pressable
                accessibilityRole="button"
                disabled={isSubmitting || receiptUpload.isPending}
                onPress={() => void handleSave()}
                style={({ pressed }) => [
                  styles.saveButton,
                  isSubmitting || receiptUpload.isPending
                    ? styles.saveButtonDisabled
                    : null,
                  { opacity: pressed ? 0.76 : 1 },
                ]}>
                {isSubmitting || receiptUpload.isPending ? (
                  <ActivityIndicator color={palette.onAction} size="small" />
                ) : (
                  <>
                    <Text style={styles.saveButtonText}>
                      Record {type === "Revenue" ? "income" : "outflow"}
                    </Text>
                    <MaterialCommunityIcons
                      color={palette.onAction}
                      name="arrow-top-right"
                      size={19}
                    />
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        animationType="fade"
        onRequestClose={closeDrawer}
        statusBarTranslucent
        transparent
        visible={activeDrawer === "date"}>
        <View style={styles.centeredModal}>
          <Pressable
            accessibilityLabel="Close calendar"
            accessibilityRole="button"
            onPress={closeDrawer}
            style={StyleSheet.absoluteFill}
          />
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.calendarScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.calendarShell}>
            <CustomCalendar
              onClose={closeDrawer}
              onSelectDate={setDate}
              selectedDate={date}
            />
          </ScrollView>
        </View>
      </Modal>

      <Modal
        animationType="fade"
        onRequestClose={closeDrawer}
        statusBarTranslucent
        transparent
        visible={activeDrawer === "amount"}>
        <View style={styles.bottomModal}>
          <Pressable
            accessibilityLabel="Close number pad"
            accessibilityRole="button"
            onPress={closeDrawer}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.numberPadShell, { paddingBottom: insets.bottom }]}>
            <UnifiedNumpad
              bottomInset={insets.bottom}
              mode="amount"
              onChange={(value) => {
                const raw = value.replace(/[^0-9.]/g, "");
                if (raw === "" || raw === ".") {
                  setAmount(raw);
                  return;
                }
                const parts = raw.split(".");
                const integer = Number.parseInt(
                  parts[0] || "0",
                  10,
                ).toLocaleString("en-US");
                setAmount(
                  parts.length > 1 ? `${integer}.${parts[1]}` : integer,
                );
              }}
              onDone={closeDrawer}
              value={amount}
            />
          </View>
        </View>
      </Modal>

      <ReminderSettingsSheet
        onClose={() => setReminderSheetOpen(false)}
        reminders={reminders}
        visible={reminderSheetOpen}
      />

      <Modal
        animationType="slide"
        onRequestClose={closeDrawer}
        statusBarTranslucent
        transparent
        visible={activeDrawer === "note"}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.bottomModal}>
          <Pressable
            accessibilityLabel="Close note editor"
            accessibilityRole="button"
            onPress={closeDrawer}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              styles.noteSheet,
              { paddingBottom: Math.max(insets.bottom, 24) },
            ]}>
            <View style={styles.sheetHandle} />
            <ScrollView
              bounces={false}
              contentContainerStyle={styles.noteScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              <View style={styles.sheetHeader}>
                <View style={styles.sheetTitleWrap}>
                  <Text style={styles.sheetEyebrow}>LEDGER CONTEXT</Text>
                  <Text style={styles.sheetTitle}>Add a note</Text>
                </View>
                <Pressable
                  accessibilityLabel="Close"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={closeDrawer}>
                  <MaterialCommunityIcons
                    color={palette.textMuted}
                    name="close"
                    size={22}
                  />
                </Pressable>
              </View>
              <TextInput
                autoFocus
                multiline
                onChangeText={setNote}
                placeholder="What should future you remember about this entry?"
                placeholderTextColor={palette.textQuiet}
                selectionColor={palette.text}
                style={styles.noteInput}
                textAlignVertical="top"
                value={note}
              />
              <Pressable
                accessibilityRole="button"
                onPress={closeDrawer}
                style={({ pressed }) => [
                  styles.sheetConfirm,
                  { opacity: pressed ? 0.74 : 1 },
                ]}>
                <Text style={styles.sheetConfirmText}>Keep note</Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <SaveFeedback
        message={feedback.message}
        onDone={closeFeedback}
        onPrimaryAction={
          feedback.type === "success" ? viewTransactions : undefined
        }
        primaryActionLabel={
          feedback.type === "success" ? "Open ledger" : undefined
        }
        title={feedback.title}
        type={feedback.type}
        visible={feedback.visible}
      />

      <CategoryEditor
        categories={editableCategories}
        onClose={closeDrawer}
        onSave={async (updated) => {
          await saveWorkspaceCategories(type, updated);
          setCategoryId((current) =>
            updated.some((category) => !category.isArchived && category.id === current)
              ? current
              : (updated.find((category) => !category.isArchived)?.id ?? "uncategorized"),
          );
        }}
        visible={activeDrawer === "category"}
      />

      <AccountManagerSheet
        onClose={() => setAccountSheetOpen(false)}
        visible={accountSheetOpen}
      />

      <TransactionDetailSheet
        onClose={() => setSelectedTransaction(null)}
        transaction={selectedTransaction}
        visible={selectedTransaction != null}
      />
    </Screen>
  );
}

const createStyles = ({ isDark, palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  fill: { flex: 1 },
  scrollContent: {
    alignSelf: "center",
    maxWidth: 720,
    paddingHorizontal: 20,
    width: "100%",
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingBottom: 16,
    paddingTop: 10,
  },
  brandMark: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 14,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    flexShrink: 0,
    height: 42,
    justifyContent: "center",
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: isDark ? 0.16 : 0.04,
    shadowRadius: 6,
    width: 42,
  },
  headerCopy: { flex: 1, gap: 2, minWidth: 150 },
  homeTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(17),
    letterSpacing: -0.35,
    lineHeight: lh(17, 22),
  },
  greeting: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 16),
  },
  networkStatus: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    flexShrink: 0,
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  networkDot: { borderRadius: 3, height: 6, width: 6 },
  networkText: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.7,
  },
  hero: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 22,
    borderWidth: 1,
    elevation: isDark ? 0 : 2,
    padding: 20,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: isDark ? 0.22 : 0.05,
    shadowRadius: 12,
  },
  heroTopline: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  heroLabel: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
  },
  heroPeriodPill: {
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  heroCode: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.6,
  },
  balance: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(38),
    fontVariant: ["tabular-nums"],
    letterSpacing: -1.2,
    lineHeight: lh(38, 44),
    marginTop: 14,
  },
  balanceCaption: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 17),
    marginTop: 6,
  },
  metricsList: {
    flexDirection: "row",
    gap: 10,
    marginTop: 18,
  },
  metricsListStacked: {
    flexDirection: "column",
  },
  metric: {
    backgroundColor: palette.surface,
    borderColor: withAlpha(palette.line, 0.75),
    borderCurve: "continuous",
    borderRadius: 14,
    borderWidth: 1,
    flex: 1,
    gap: 6,
    minWidth: 0,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  metricStacked: {
    flex: 0,
    gap: 4,
  },
  metricLabelRow: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 0,
    gap: 6,
  },
  metricSignal: {
    borderRadius: 3.5,
    height: 7,
    width: 7,
  },
  metricLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.7,
  },
  metricValue: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
    fontSize: fs(16),
    fontVariant: ["tabular-nums"],
    lineHeight: lh(16, 22),
  },
  accountsStrip: {
    gap: 8,
    paddingTop: 12,
  },
  accountChip: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 7,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  accountChipActive: {
    borderColor: palette.action,
  },
  accountChipName: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
    maxWidth: 140,
  },
  accountChipNameActive: {
    color: palette.action,
  },
  accountChipCode: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
  },
  accountAddChip: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  accountAddText: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
  },
  reportingNotice: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.warning, 0.08),
    borderColor: withAlpha(palette.warning, 0.35),
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  reportingNoticeText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(10),
    lineHeight: lh(10, 15),
  },
  primaryCta: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderCurve: "continuous",
    borderRadius: 16,
    elevation: isDark ? 0 : 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    marginTop: 14,
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 12,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.2 : 0.08,
    shadowRadius: 8,
  },
  primaryCtaText: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(14),
    lineHeight: lh(14, 19),
  },
  syncLine: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 4,
    paddingVertical: 12,
  },
  syncText: {
    color: palette.textMuted,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 16),
  },
  sectionHeading: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
    marginBottom: 10,
    marginTop: 10,
  },
  sectionTitle: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
    fontSize: fs(17),
    lineHeight: lh(17, 22),
  },
  sectionAction: {
    color: palette.action,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
    lineHeight: lh(13, 18),
  },
  ledger: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 18,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    overflow: "hidden",
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.18 : 0.04,
    shadowRadius: 8,
  },
  ledgerRow: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderBottomColor: withAlpha(palette.line, isDark ? 0.85 : 0.65),
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 70,
    paddingHorizontal: 14,
    paddingVertical: 12,
    position: "relative",
  },
  ledgerRowStacked: {
    alignItems: "flex-start",
  },
  ledgerRowLast: { borderBottomWidth: 0 },
  transactionIcon: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    flexShrink: 0,
    height: 40,
    justifyContent: "center",
    marginRight: 12,
    width: 40,
  },
  transactionCopy: {
    flex: 1,
    gap: 3,
    marginRight: 8,
    minWidth: 0,
  },
  transactionName: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(14),
    lineHeight: lh(14, 19),
  },
  transactionMetaRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  sourcePill: {
    backgroundColor: withAlpha(palette.action, isDark ? 0.18 : 0.08),
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  sourcePillText: {
    color: palette.action,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(9),
    letterSpacing: 0.3,
  },
  transactionMeta: {
    color: palette.textMuted,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(11),
    fontVariant: ["tabular-nums"],
    lineHeight: lh(11, 15),
  },
  transactionAmount: {
    flexShrink: 0,
    fontFamily: fonts.bodyBold,
    fontSize: fs(14),
    fontVariant: ["tabular-nums"],
    lineHeight: lh(14, 20),
    textAlign: "right",
  },
  transactionAmountStacked: {
    marginTop: 4,
    textAlign: "left",
  },
  stateRow: {
    alignItems: "center",
    backgroundColor: palette.surface,
    flexDirection: "row",
    gap: 10,
    justifyContent: "center",
    minHeight: 92,
    padding: 18,
  },
  stateText: {
    color: palette.textMuted,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 18),
  },
  emptyLedger: { backgroundColor: palette.surfaceRaised, gap: 7, padding: 20 },
  emptyTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(17),
    lineHeight: lh(17, 23),
  },
  emptyBody: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 18),
  },
  captureSection: { marginTop: 18 },
  composer: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 22,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    overflow: "hidden",
    padding: 16,
    position: "relative",
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.18 : 0.04,
    shadowRadius: 8,
  },
  typeSwitch: {
    backgroundColor: isDark
      ? palette.surface
      : withAlpha(palette.line, 0.55),
    borderColor: withAlpha(palette.line, 0.8),
    borderCurve: "continuous",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    marginBottom: 14,
    padding: 4,
  },
  typeOption: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 10,
    flex: 1,
    justifyContent: "center",
    minHeight: 42,
    paddingVertical: 8,
  },
  typeOptionActive: {
    backgroundColor: palette.surfaceRaised,
    elevation: isDark ? 0 : 1,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: isDark ? 0.2 : 0.06,
    shadowRadius: 4,
  },
  typeLabel: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
    lineHeight: lh(13, 18),
  },
  typeLabelActive: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
  },
  amountField: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 8,
    minHeight: 82,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  amountFieldActive: {
    borderColor: palette.action,
    borderWidth: 1.5,
  },
  amountCurrency: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(22),
    lineHeight: lh(22, 28),
  },
  amountInput: {
    color: palette.text,
    flex: 1,
    fontFamily: fonts.ledgerBold,
    fontSize: fs(36),
    fontVariant: ["tabular-nums"],
    letterSpacing: -0.8,
    lineHeight: lh(36, 44),
    minWidth: 0,
  },
  amountPlaceholder: { color: palette.textQuiet },
  detailsLedger: { borderBottomColor: palette.line, borderBottomWidth: 1 },
  detailRow: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 50,
    paddingHorizontal: 4,
    paddingVertical: 12,
  },
  detailRowLast: {
    borderBottomWidth: 0,
  },
  detailStackedCopy: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  detailLabel: {
    color: palette.textQuiet,
    flexShrink: 0,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 1,
    minWidth: 76,
  },
  detailValue: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 18),
    textAlign: "right",
  },
  detailValueStacked: {
    flex: 0,
    textAlign: "left",
  },
  rateCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  rateHint: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(10),
    lineHeight: lh(10, 14),
  },
  rateInput: {
    color: palette.text,
    fontFamily: fonts.ledgerBold,
    fontSize: fs(13),
    fontVariant: ["tabular-nums"],
    minHeight: 40,
    minWidth: 108,
    paddingHorizontal: 10,
    paddingVertical: 6,
    textAlign: "right",
  },
  receiptSelection: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.signalCyan, 0.025),
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: 9,
    minHeight: 42,
    overflow: "hidden",
    paddingHorizontal: 9,
    paddingVertical: 8,
    position: "relative",
  },
  receiptSignal: {
    backgroundColor: palette.signalCyan,
    bottom: 0,
    left: 0,
    position: "absolute",
    top: 0,
    width: 1,
  },
  receiptSelectionText: {
    color: palette.textQuiet,
    flex: 1,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    fontVariant: ["tabular-nums"],
    letterSpacing: 0.35,
  },
  receiptRemove: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.6,
  },
  categoryHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 16,
  },
  editLabel: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
    lineHeight: lh(12, 17),
  },
  categoryList: { gap: 8, paddingBottom: 18, paddingTop: 12 },
  categoryChip: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 7,
    maxWidth: 220,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  categoryChipActive: {
    backgroundColor: withAlpha(palette.action, isDark ? 0.22 : 0.1),
    borderColor: palette.action,
  },
  categoryDot: { borderRadius: 4, height: 8, width: 8 },
  categoryLabel: {
    color: palette.textMuted,
    flexShrink: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
    lineHeight: lh(12, 16),
  },
  categoryLabelActive: { color: palette.action },
  receiptProgress: { gap: 7, marginBottom: 14 },
  receiptProgressTrack: {
    backgroundColor: palette.line,
    height: 2,
    width: "100%",
  },
  receiptProgressFill: { backgroundColor: palette.signalCyan, height: 2 },
  receiptProgressText: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.45,
  },
  saveButton: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderCurve: "continuous",
    borderRadius: 16,
    flexDirection: "row",
    gap: 9,
    justifyContent: "center",
    minHeight: 54,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  saveButtonDisabled: { opacity: 0.52 },
  saveButtonText: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
    lineHeight: lh(13, 18),
  },
  centeredModal: {
    backgroundColor: withAlpha(palette.black, 0.78),
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 24,
  },
  calendarShell: {
    maxHeight: "88%",
    width: "100%",
    zIndex: 1,
  },
  calendarScrollContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  bottomModal: {
    backgroundColor: withAlpha(palette.black, 0.68),
    flex: 1,
    justifyContent: "flex-end",
  },
  numberPadShell: {
    backgroundColor: palette.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
  },
  noteSheet: {
    backgroundColor: palette.surface,
    borderTopColor: palette.lineStrong,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    gap: 14,
    maxHeight: "86%",
    paddingHorizontal: 20,
    paddingTop: 11,
    zIndex: 1,
  },
  noteScrollContent: {
    gap: 16,
  },
  sheetHandle: {
    alignSelf: "center",
    backgroundColor: palette.lineStrong,
    borderRadius: 3,
    height: 4,
    width: 38,
  },
  sheetHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  sheetTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  sheetEyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 1,
  },
  sheetTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(23),
    lineHeight: lh(23, 29),
    marginTop: 3,
  },
  noteInput: {
    backgroundColor: palette.canvasRaised,
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    color: palette.text,
    fontFamily: fonts.body,
    fontSize: fs(14),
    lineHeight: lh(14, 20),
    maxHeight: 220,
    minHeight: 132,
    padding: 15,
  },
  sheetConfirm: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderCurve: "continuous",
    borderRadius: 15,
    justifyContent: "center",
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  sheetConfirmText: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
    lineHeight: lh(13, 18),
  },
});
