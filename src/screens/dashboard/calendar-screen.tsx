import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { AccountManagerSheet } from "@/components/finance/account-manager-sheet";
import { LedgerEntryRow } from "@/components/finance/ledger-entry-row";
import { PageHeading } from "@/components/finance/page-heading";
import { PeriodNavigator } from "@/components/finance/period-navigator";
import { SegmentedControl } from "@/components/finance/segmented-control";
import { StatePanel } from "@/components/finance/state-panel";
import { SummaryRail } from "@/components/finance/summary-rail";
import { TransactionDetailSheet } from "@/components/finance/transaction-detail-sheet";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { useOffline } from "@/context/offline-context";
import {
  filterLedgerTransactions,
  resolveLedgerSearchRange,
  type LedgerFilter,
  type LedgerSearchRangePreset,
} from "@/features/transactions/ledger-search";
import { formatLastSyncedAt } from "@/features/transactions/offline-queue";
import {
  useRestoreTransaction,
  useTransactionRangeSearch,
  useTransactions,
} from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import { backendErrorMessage } from "@/services/backend/errors";
import {
  calcDailyTotals,
  calcMonthSummary,
  generateTransactionIdempotencyKey,
  partitionTransactionsForReporting,
  type Transaction,
} from "@/services/supabase/transaction-service";
import { useAppStore } from "@/store/use-app-store";
import { withAlpha } from "@/theme/colors";
import {
  formatCompactMoney,
  formatMoney,
  subtractAmountsExact,
} from "@/utils/money";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router, type Href } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "@/components/ui/pressable";
import { ROUTES } from "@/navigation/route-names";

const DAYS_OF_WEEK = ["M", "T", "W", "T", "F", "S", "S"];

type LedgerMode = "list" | "calendar";

const RANGE_OPTIONS: { label: string; value: LedgerSearchRangePreset }[] = [
  { label: "This month", value: "month" },
  { label: "3 months", value: "last_3_months" },
  { label: "12 months", value: "last_12_months" },
  { label: "Custom", value: "custom" },
];

type CalendarDay = {
  dateKey: string;
  day: number;
  isCurrentMonth: boolean;
};

type LedgerSection = {
  data: Transaction[];
  dayNet: number | null;
  key: string;
  title: string;
};

const MODE_OPTIONS = [
  { label: "List", value: "list" },
  { label: "Calendar", value: "calendar" },
] satisfies { label: string; value: LedgerMode }[];

const FILTER_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Income", value: "income" },
  { label: "Outflow", value: "outflow" },
  { label: "Needs sync", value: "pending" },
] satisfies { label: string; value: LedgerFilter }[];

function dateFromKey(dateKey: string) {
  const [year, month, day] = dateKey.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function dateKeyFor(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function sectionTitle(dateKey: string) {
  return dateFromKey(dateKey).toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    weekday: "long",
  });
}

function buildCalendarDays(year: number, month: number): CalendarDay[] {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const mondayOffset = (firstWeekday + 6) % 7;
  const firstGridDate = new Date(year, month - 1, 1 - mondayOffset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(
      firstGridDate.getFullYear(),
      firstGridDate.getMonth(),
      firstGridDate.getDate() + index,
    );
    return {
      dateKey: dateKeyFor(
        date.getFullYear(),
        date.getMonth() + 1,
        date.getDate(),
      ),
      day: date.getDate(),
      isCurrentMonth:
        date.getFullYear() === year && date.getMonth() + 1 === month,
    };
  });
}

function CalendarGrid({
  currency,
  dailyTotals,
  days,
  onSelectDay,
  selectedDay,
}: {
  currency: ReturnType<typeof useAppStore.getState>["currency"];
  dailyTotals: ReturnType<typeof calcDailyTotals>;
  days: CalendarDay[];
  onSelectDay: (dateKey: string) => void;
  selectedDay: string | null;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const today = new Date();
  const todayKey = dateKeyFor(
    today.getFullYear(),
    today.getMonth() + 1,
    today.getDate(),
  );

  return (
    <View style={styles.calendarPanel}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.weekdays}>
        {DAYS_OF_WEEK.map((label, index) => (
          <Text key={`${label}-${index}`} style={styles.weekday}>
            {label}
          </Text>
        ))}
      </View>
      <View style={styles.calendarGrid}>
        {days.map((item) => {
          const totals = dailyTotals[item.dateKey];
          const net = totals
            ? subtractAmountsExact(totals.revenue, totals.expenditure)
            : 0;
          const isSelected = selectedDay === item.dateKey;
          const isToday = todayKey === item.dateKey;

          return (
            <Pressable
              accessibilityLabel={`${dateFromKey(item.dateKey).toLocaleDateString("en-US", {
                day: "numeric",
                month: "long",
                weekday: "long",
              })}${totals ? `, net ${formatMoney(net, currency)}` : ", no entries"}`}
              accessibilityRole="button"
              accessibilityState={{
                disabled: !item.isCurrentMonth,
                selected: isSelected,
              }}
              disabled={!item.isCurrentMonth}
              key={item.dateKey}
              onPress={() => onSelectDay(item.dateKey)}
              style={({ pressed }) => [
                styles.calendarCell,
                isSelected ? styles.calendarCellSelected : null,
                { opacity: pressed ? 0.58 : item.isCurrentMonth ? 1 : 0.28 },
              ]}>
              <View
                style={[
                  styles.dayNumberWrap,
                  isToday ? styles.todayNumberWrap : null,
                ]}>
                <Text
                  style={[
                    styles.dayNumber,
                    isSelected && !isToday ? styles.selectedNumber : null,
                    isToday ? styles.todayNumber : null,
                  ]}>
                  {item.day}
                </Text>
              </View>
              {totals ? (
                <View style={styles.dayTotalWrap}>
                  <View
                    style={[
                      styles.daySignal,
                      {
                        backgroundColor:
                          net >= 0 ? palette.income : palette.expense,
                      },
                    ]}
                  />
                  <Text
                    adjustsFontSizeToFit
                    maxFontSizeMultiplier={1.35}
                    minimumFontScale={0.65}
                    numberOfLines={1}
                    style={styles.dayTotal}>
                    {formatCompactMoney(Math.abs(net), currency)}
                  </Text>
                </View>
              ) : (
                <View style={styles.emptyDaySignal} />
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function CalendarScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { accounts, categoriesById } = useWorkspace();
  const {
    conflictCount,
    failedCount,
    isOnline,
    lastSyncedAt,
    openConflictResolver,
    pendingCount,
  } = useOffline();
  const currency = useAppStore((state) => state.currency);
  const [currentMonth, setCurrentMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [mode, setMode] = useState<LedgerMode>("list");
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [rangePreset, setRangePreset] =
    useState<LedgerSearchRangePreset>("month");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [search, setSearch] = useState("");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [recentlyDeleted, setRecentlyDeleted] = useState<{
    idempotencyKey: string;
    transaction: Transaction;
  } | null>(null);

  const restoreMutation = useRestoreTransaction();

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth() + 1;
  const searchRange = useMemo(
    () =>
      resolveLedgerSearchRange({
        customEndDate,
        customStartDate,
        preset: rangePreset,
        referenceMonth: month,
        referenceYear: year,
      }),
    [customEndDate, customStartDate, month, rangePreset, year],
  );
  const isRangeMode = mode === "list" && rangePreset !== "month";

  const monthQuery = useTransactions(year, month);
  const rangeQuery = useTransactionRangeSearch({
    enabled: isRangeMode,
    endDate: searchRange.endDate,
    startDate: searchRange.startDate,
  });

  const transactions = useMemo(
    () =>
      isRangeMode
        ? (rangeQuery.data ?? [])
        : (monthQuery.data ?? []),
    [isRangeMode, monthQuery.data, rangeQuery.data],
  );
  const isCacheComplete = isRangeMode ? true : monthQuery.isCacheComplete;
  const isError = isRangeMode ? rangeQuery.isError : monthQuery.isError;
  const isLoading = isRangeMode ? rangeQuery.isLoading : monthQuery.isLoading;
  const isRefetching = isRangeMode
    ? rangeQuery.isRefetching
    : monthQuery.isRefetching;
  const refetch = isRangeMode ? rangeQuery.refetch : monthQuery.refetch;

  const accountNamesById = useMemo(
    () => Object.fromEntries(accounts.map((item) => [item.id, item.name])),
    [accounts],
  );
  const effectiveAccountFilter =
    accountFilter === "all" ||
    accounts.some((account) => account.id === accountFilter)
      ? accountFilter
      : "all";
  const scopedTransactions = useMemo(
    () =>
      effectiveAccountFilter === "all"
        ? transactions
        : transactions.filter(
            (transaction) => transaction.account_id === effectiveAccountFilter,
          ),
    [effectiveAccountFilter, transactions],
  );

  const {
    confirmed: baseTransactions,
    excludedCurrencies,
    excludedCurrencyCount: excludedCount,
    unsyncedLocalCount,
  } = useMemo(
    () => partitionTransactionsForReporting(scopedTransactions, currency.code),
    [currency.code, scopedTransactions],
  );
  const summary = useMemo(
    () => calcMonthSummary(baseTransactions),
    [baseTransactions],
  );
  const dailyTotals = useMemo(
    () => calcDailyTotals(baseTransactions),
    [baseTransactions],
  );
  const calendarDays = useMemo(
    () => buildCalendarDays(year, month),
    [month, year],
  );

  const filteredTransactions = useMemo(
    () =>
      filterLedgerTransactions(transactions, {
        accountId: effectiveAccountFilter,
        categoriesById,
        filter,
        query: search,
      }).sort((first, second) =>
        `${second.transaction_date}-${second.created_at}`.localeCompare(
          `${first.transaction_date}-${first.created_at}`,
        ),
      ),
    [categoriesById, effectiveAccountFilter, filter, search, transactions],
  );

  const sections = useMemo<LedgerSection[]>(() => {
    const grouped = new Map<string, Transaction[]>();
    for (const transaction of filteredTransactions) {
      const key = transaction.transaction_date.slice(0, 10);
      const existing = grouped.get(key) ?? [];
      existing.push(transaction);
      grouped.set(key, existing);
    }

    return [...grouped.entries()].map(([key, data]) => {
      const confirmedTotal = dailyTotals[key];
      const dayNet = confirmedTotal
        ? subtractAmountsExact(confirmedTotal.revenue, confirmedTotal.expenditure)
        : null;
      return {
        data,
        dayNet,
        key,
        title: sectionTitle(key),
      };
    });
  }, [dailyTotals, filteredTransactions]);

  const selectedDayTransactions = useMemo(
    () =>
      filteredTransactions.filter(
        (transaction) =>
          transaction.transaction_date.slice(0, 10) === selectedDay,
      ),
    [filteredTransactions, selectedDay],
  );

  const monthLabel = currentMonth.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const changeMonth = useCallback(
    (offset: number) => {
      setCurrentMonth(new Date(year, month - 1 + offset, 1));
      setSelectedDay(null);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [month, year],
  );

  const chooseMode = useCallback((nextMode: LedgerMode) => {
    setMode(nextMode);
    void Haptics.selectionAsync();
  }, []);

  const chooseFilter = useCallback((nextFilter: LedgerFilter) => {
    setFilter(nextFilter);
    void Haptics.selectionAsync();
  }, []);

  const chooseDay = useCallback((dateKey: string) => {
    setSelectedDay((current) => (current === dateKey ? null : dateKey));
    void Haptics.selectionAsync();
  }, []);

  const keyExtractor = useCallback((item: Transaction) => item.id, []);

  const renderItem = useCallback(
    ({ item }: { item: Transaction }) => (
      <LedgerEntryRow
        accountName={accountNamesById[item.account_id]}
        categoriesById={categoriesById}
        currency={currency}
        onPress={() => setSelectedTransaction(item)}
        transaction={item}
      />
    ),
    [accountNamesById, categoriesById, currency],
  );

  const handleUndoDelete = useCallback(async () => {
    if (!recentlyDeleted) return;
    try {
      await restoreMutation.mutateAsync({
        idempotencyKey: recentlyDeleted.idempotencyKey,
        transaction: recentlyDeleted.transaction,
      });
      setRecentlyDeleted(null);
    } catch (error) {
      Alert.alert("Could not undo delete", backendErrorMessage(error));
    }
  }, [recentlyDeleted, restoreMutation]);

  const renderSectionHeader = useCallback(
    ({ section }: { section: LedgerSection }) => {
      const hasNet = section.dayNet !== null;
      const formattedNet =
        section.dayNet !== null
          ? `${section.dayNet > 0 ? "+" : section.dayNet < 0 ? "−" : ""}${formatMoney(Math.abs(section.dayNet), currency)}`
          : `${section.data.length.toString().padStart(2, "0")}`;
      return (
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionDate}>{section.title}</Text>
          <Text
            style={[
              styles.sectionCount,
              hasNet && section.dayNet! > 0
                ? { color: palette.income }
                : null,
            ]}>
            {formattedNet}
          </Text>
        </View>
      );
    },
    [currency, palette.income, styles],
  );

  const header = (
    <View style={styles.headerContent}>
      <PageHeading
        description={`Search every original-currency entry. Summary and calendar signals use the ${currency.code} reporting base.`}
        eyebrow="RECORD / PERSONAL"
        title="Ledger"
      />
      <SegmentedControl
        accessibilityLabel="Ledger view"
        onChange={chooseMode}
        options={MODE_OPTIONS}
        value={mode}
      />
      <PeriodNavigator
        label={isRangeMode ? searchRange.label : monthLabel}
        onNext={() => changeMonth(1)}
        onPrevious={() => changeMonth(-1)}
      />
      <SummaryRail
        items={[
          {
            label: "NET",
            tone: summary.remaining >= 0 ? "income" : "expense",
            value: formatCompactMoney(summary.remaining, currency),
          },
          {
            label: "INCOME",
            tone: "income",
            value: formatCompactMoney(summary.totalRevenue, currency),
          },
          {
            label: "OUTFLOW",
            tone: "expense",
            value: formatCompactMoney(summary.totalExpenditure, currency),
          },
        ]}
      />

      {excludedCount > 0 || unsyncedLocalCount > 0 ? (
        <View accessibilityRole="alert" style={styles.exclusionWarning}>
          <MaterialCommunityIcons
            color={palette.warning}
            name="alert-circle-outline"
            size={15}
          />
          <Text style={styles.exclusionWarningText}>
            {[
              excludedCount > 0
                ? `${excludedCount} ${excludedCount === 1 ? "entry" : "entries"} (${excludedCurrencies.join(", ")}) excluded from ${currency.code} confirmed totals.`
                : null,
              unsyncedLocalCount > 0
                ? `${unsyncedLocalCount} unsynced local ${unsyncedLocalCount === 1 ? "entry" : "entries"} excluded until synced.`
                : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </Text>
        </View>
      ) : null}

      {!isOnline && !isCacheComplete && transactions.length > 0 ? (
        <View accessibilityRole="alert" style={styles.exclusionWarning}>
          <MaterialCommunityIcons
            color={palette.warning}
            name="cloud-off-outline"
            size={15}
          />
          <Text style={styles.exclusionWarningText}>
            Incomplete offline cache · server entries for {monthLabel} have not
            been fetched yet.
          </Text>
        </View>
      ) : null}

      <View style={styles.searchBox}>
        <MaterialCommunityIcons
          color={palette.textQuiet}
          name="magnify"
          size={18}
        />
        <TextInput
          accessibilityLabel="Search ledger"
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setSearch}
          placeholder="Search note, category, amount"
          placeholderTextColor={palette.textQuiet}
          returnKeyType="search"
          style={styles.searchInput}
          value={search}
        />
        {search.length > 0 ? (
          <Pressable
            accessibilityLabel="Clear search"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSearch("")}
            style={({ pressed }) => [
              styles.searchClear,
              { opacity: pressed ? 0.5 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="close"
              size={18}
            />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.filters}>
        {FILTER_OPTIONS.map((option) => {
          const selected = filter === option.value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={option.value}
              onPress={() => chooseFilter(option.value)}
              style={({ pressed }) => [
                styles.filter,
                selected ? styles.filterSelected : null,
                { opacity: pressed ? 0.58 : 1 },
              ]}>
              <Text
                style={[
                  styles.filterText,
                  selected ? styles.filterTextSelected : null,
                ]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {mode === "list" ? (
        <View style={styles.multiSearchPanel}>
          <ScrollView
            contentContainerStyle={styles.chipScroller}
            horizontal
            showsHorizontalScrollIndicator={false}>
            {RANGE_OPTIONS.map((option) => {
              const selected = rangePreset === option.value;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={option.value}
                  onPress={() => {
                    setRangePreset(option.value);
                    void Haptics.selectionAsync();
                  }}
                  style={({ pressed }) => [
                    styles.compactChip,
                    selected ? styles.compactChipSelected : null,
                    { opacity: pressed ? 0.6 : 1 },
                  ]}>
                  <Text
                    style={[
                      styles.compactChipText,
                      selected ? styles.compactChipTextSelected : null,
                    ]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {rangePreset === "custom" ? (
            <View style={styles.customRangeRow}>
              <TextInput
                accessibilityLabel="Search start date"
                onChangeText={setCustomStartDate}
                placeholder="Start YYYY-MM-DD"
                placeholderTextColor={palette.textQuiet}
                style={styles.customRangeInput}
                value={customStartDate}
              />
              <Text style={styles.customRangeDash}>to</Text>
              <TextInput
                accessibilityLabel="Search end date"
                onChangeText={setCustomEndDate}
                placeholder="End YYYY-MM-DD"
                placeholderTextColor={palette.textQuiet}
                style={styles.customRangeInput}
                value={customEndDate}
              />
            </View>
          ) : null}
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.accountFilterRow}
        horizontal
        showsHorizontalScrollIndicator={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: effectiveAccountFilter === "all" }}
          onPress={() => setAccountFilter("all")}
          style={({ pressed }) => [
            styles.compactChip,
            effectiveAccountFilter === "all" ? styles.compactChipSelected : null,
            { opacity: pressed ? 0.6 : 1 },
          ]}>
          <Text
            style={[
              styles.compactChipText,
              effectiveAccountFilter === "all"
                ? styles.compactChipTextSelected
                : null,
            ]}>
            All accounts
          </Text>
        </Pressable>
        {accounts.map((account) => {
          const selected = effectiveAccountFilter === account.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={account.id}
              onPress={() => setAccountFilter(account.id)}
              style={({ pressed }) => [
                styles.compactChip,
                selected ? styles.compactChipSelected : null,
                { opacity: pressed ? 0.6 : 1 },
              ]}>
              <Text
                style={[
                  styles.compactChipText,
                  selected ? styles.compactChipTextSelected : null,
                ]}>
                {account.name}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityLabel="Manage accounts"
          accessibilityRole="button"
          onPress={() => setAccountSheetOpen(true)}
          style={({ pressed }) => [
            styles.compactChip,
            { opacity: pressed ? 0.6 : 1 },
          ]}>
          <MaterialCommunityIcons
            color={palette.textMuted}
            name="cog-outline"
            size={14}
          />
          <Text style={styles.compactChipText}>Accounts</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Import bank statement"
          accessibilityRole="button"
          onPress={() => router.push(ROUTES.IMPORTS as Href)}
          style={({ pressed }) => [
            styles.compactChip,
            { opacity: pressed ? 0.6 : 1 },
          ]}>
          <MaterialCommunityIcons
            color={palette.textMuted}
            name="file-upload-outline"
            size={14}
          />
          <Text style={styles.compactChipText}>Import statement</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Reconcile account statements"
          accessibilityRole="button"
          onPress={() => router.push(ROUTES.RECONCILIATION as Href)}
          style={({ pressed }) => [
            styles.compactChip,
            { opacity: pressed ? 0.6 : 1 },
          ]}>
          <MaterialCommunityIcons
            color={palette.textMuted}
            name="scale-balance"
            size={14}
          />
          <Text style={styles.compactChipText}>Reconcile</Text>
        </Pressable>
      </ScrollView>

      {recentlyDeleted ? (
        <View accessibilityRole="alert" style={styles.undoBanner}>
          <MaterialCommunityIcons
            color={palette.textMuted}
            name="trash-can-outline"
            size={16}
          />
          <Text numberOfLines={1} style={styles.undoBannerText}>
            Deleted{" "}
            {recentlyDeleted.transaction.note ||
              categoriesById[recentlyDeleted.transaction.category_id]?.label ||
              "entry"}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={restoreMutation.isPending}
            onPress={() => void handleUndoDelete()}
            style={({ pressed }) => [
              styles.undoButton,
              { opacity: pressed ? 0.6 : 1 },
            ]}>
            <Text style={styles.undoButtonText}>
              {restoreMutation.isPending ? "Restoring…" : "Undo"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Dismiss undo delete banner"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setRecentlyDeleted(null)}>
            <MaterialCommunityIcons
              color={palette.textQuiet}
              name="close"
              size={16}
            />
          </Pressable>
        </View>
      ) : null}

      {conflictCount > 0 ? (
        <View accessibilityRole="alert" style={styles.conflictBanner}>
          <MaterialCommunityIcons
            color={palette.expense}
            name="alert-octagon-outline"
            size={16}
          />
          <Text style={styles.conflictBannerText}>
            Conflict · {conflictCount}{" "}
            {conflictCount === 1
              ? "sync operation needs resolution"
              : "sync operations need resolution"}
          </Text>
          <Pressable
            accessibilityLabel={
              conflictCount === 1 ? "Review conflict" : "Resolve conflicts"
            }
            accessibilityRole="button"
            onPress={openConflictResolver}
            style={({ pressed }) => [
              styles.conflictButton,
              { opacity: pressed ? 0.58 : 1 },
            ]}>
            <Text style={styles.conflictButtonText}>
              {conflictCount === 1 ? "Review conflict" : "Resolve conflicts"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.resultLine}>
        <Text style={styles.resultCount}>
          {filteredTransactions.length} {filteredTransactions.length === 1 ? "ENTRY" : "ENTRIES"}
        </Text>
        <View style={styles.resultRule} />
        {lastSyncedAt != null || failedCount > 0 || pendingCount > 0 ? (
          <Text style={styles.resultSyncMeta}>
            {conflictCount > 0
              ? `CONFLICT (${conflictCount})`
              : failedCount > 0
                ? `SYNC FAILED (${failedCount})`
                : pendingCount > 0
                  ? `QUEUED (${pendingCount})`
                  : ""}
            {lastSyncedAt != null
              ? `${conflictCount > 0 || failedCount > 0 || pendingCount > 0 ? " · " : ""}LAST SYNCED ${formatLastSyncedAt(lastSyncedAt).toUpperCase()}`
              : ""}
          </Text>
        ) : null}
        <Text style={styles.resultCode}>{currency.code}</Text>
      </View>

      {isError && transactions.length > 0 ? (
        <View accessibilityRole="alert" style={styles.refreshBanner}>
          <MaterialCommunityIcons
            color={palette.expense}
            name="alert-circle-outline"
            size={16}
          />
          <Text style={styles.refreshBannerText}>
            Could not refresh this period. Showing cached entries.
          </Text>
          <Pressable
            accessibilityLabel="Retry loading ledger"
            accessibilityRole="button"
            onPress={() => void refetch()}
            style={({ pressed }) => [
              styles.refreshRetry,
              { opacity: pressed ? 0.58 : 1 },
            ]}>
            <Text style={styles.refreshRetryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );

  const stateContent = isLoading ? (
    <StatePanel
      description="Reading the local cache and current month."
      loading
      title="Opening your ledger"
    />
  ) : !isOnline && !isCacheComplete && transactions.length === 0 ? (
    <StatePanel
      actionLabel={isError ? "Retry" : undefined}
      description="Reconnect to load this month from the server, or add an entry offline."
      onAction={isError ? () => void refetch() : undefined}
      title="Offline · incomplete cache for this month"
    />
  ) : !isOnline && isCacheComplete && transactions.length === 0 ? (
    <StatePanel
      description={`No entries were recorded in ${monthLabel}.`}
      title="Empty cached month"
    />
  ) : isError && transactions.length === 0 ? (
    <StatePanel
      actionLabel="Retry"
      description="Your saved data is untouched. Try reading this period again."
      onAction={() => void refetch()}
      title="Ledger unavailable"
    />
  ) : (
    <StatePanel
      description={
        search.length > 0 || filter !== "all"
          ? "Clear the search or choose another filter."
          : "Record a movement on Home and it will appear here."
      }
      title="No matching entries"
    />
  );

  const listContentContainerStyle = [
    styles.listContent,
    { paddingBottom: 116 + insets.bottom },
  ];

  return (
    <>
      <Screen backgroundColor={palette.canvas} className="px-0">
        <SignalThreads intensity="quiet" />
        {mode === "list" ? (
          <SectionList
            contentContainerStyle={listContentContainerStyle}
            contentInsetAdjustmentBehavior="automatic"
            keyExtractor={keyExtractor}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={styles.stateWrap}>{stateContent}</View>
            }
            ListHeaderComponent={header}
            refreshControl={
              <RefreshControl
                colors={[palette.textMuted]}
                onRefresh={() => void refetch()}
                refreshing={isRefetching}
                tintColor={palette.textMuted}
              />
            }
            renderItem={renderItem}
            renderSectionHeader={renderSectionHeader}
            sections={sections}
            showsVerticalScrollIndicator={false}
            stickySectionHeadersEnabled={false}
          />
        ) : (
          <ScrollView
            contentContainerStyle={listContentContainerStyle}
            contentInsetAdjustmentBehavior="automatic"
            keyboardDismissMode="on-drag"
            refreshControl={
              <RefreshControl
                colors={[palette.textMuted]}
                onRefresh={() => void refetch()}
                refreshing={isRefetching}
                tintColor={palette.textMuted}
              />
            }
            showsVerticalScrollIndicator={false}>
            {header}
            {isLoading || (transactions.length === 0 && (isError || !isOnline)) ? (
              <View style={styles.stateWrap}>{stateContent}</View>
            ) : (
              <>
                <CalendarGrid
                  currency={currency}
                  dailyTotals={dailyTotals}
                  days={calendarDays}
                  onSelectDay={chooseDay}
                  selectedDay={selectedDay}
                />

                <View style={styles.selectedHeader}>
                  <Text style={styles.selectedLabel}>
                    {selectedDay
                      ? sectionTitle(selectedDay).toLocaleUpperCase()
                      : "DAY DETAIL"}
                  </Text>
                  <Text style={styles.selectedCount}>
                    {selectedDayTransactions.length
                      .toString()
                      .padStart(2, "0")}
                  </Text>
                </View>

                <View style={styles.selectedLedger}>
                  {selectedDay == null ? (
                    <View style={styles.selectedStateWrap}>
                      <StatePanel
                        description="Select a date to isolate its income and outflow."
                        title="Choose a day"
                      />
                    </View>
                  ) : selectedDayTransactions.length === 0 ? (
                    <View style={styles.selectedStateWrap}>
                      <StatePanel
                        description="There are no matching entries for this date."
                        title="Quiet day"
                      />
                    </View>
                  ) : (
                    selectedDayTransactions.map((transaction) => (
                      <LedgerEntryRow
                        accountName={accountNamesById[transaction.account_id]}
                        categoriesById={categoriesById}
                        currency={currency}
                        key={transaction.id}
                        onPress={() => setSelectedTransaction(transaction)}
                        transaction={transaction}
                      />
                    ))
                  )}
                </View>
              </>
            )}
          </ScrollView>
        )}
      </Screen>
      <TransactionDetailSheet
        onClose={() => setSelectedTransaction(null)}
        onDeleted={(deleted) =>
          setRecentlyDeleted({
            idempotencyKey: generateTransactionIdempotencyKey("update"),
            transaction: deleted,
          })
        }
        transaction={selectedTransaction}
        visible={selectedTransaction != null}
      />
      <AccountManagerSheet
        onClose={() => setAccountSheetOpen(false)}
        visible={accountSheetOpen}
      />
    </>
  );
}

const createStyles = ({ isDark, palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  exclusionWarning: {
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
  exclusionWarningText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(10),
    lineHeight: lh(10, 15),
  },
  listContent: {
    alignSelf: "center",
    maxWidth: 720,
    width: "100%",
  },
  headerContent: { paddingHorizontal: 20 },
  searchBox: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  searchInput: {
    color: palette.text,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(13),
    minHeight: 44,
    minWidth: 0,
    paddingVertical: 0,
  },
  searchClear: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    minWidth: 44,
  },
  filters: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 12,
  },
  filter: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 40,
    paddingHorizontal: 15,
    paddingVertical: 7,
  },
  filterSelected: {
    backgroundColor: palette.action,
    borderColor: palette.action,
  },
  filterText: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
  },
  filterTextSelected: { color: palette.onAction },
  multiSearchPanel: {
    gap: 10,
    paddingBottom: 10,
  },
  chipScroller: {
    gap: 8,
  },
  accountFilterRow: {
    gap: 8,
    paddingBottom: 12,
  },
  compactChip: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 13,
    paddingVertical: 6,
  },
  compactChipSelected: {
    backgroundColor: withAlpha(palette.action, isDark ? 0.22 : 0.1),
    borderColor: palette.action,
  },
  compactChipText: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  compactChipTextSelected: {
    color: palette.action,
  },
  customRangeRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  customRangeInput: {
    backgroundColor: palette.surface,
    borderColor: palette.lineStrong,
    borderRadius: 10,
    borderWidth: 1,
    color: palette.text,
    flex: 1,
    fontFamily: fonts.ledger,
    fontSize: fs(11),
    minHeight: 42,
    paddingHorizontal: 10,
  },
  customRangeDash: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(10),
  },
  undoBanner: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: palette.lineStrong,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  undoBannerText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(11),
    minWidth: 0,
  },
  undoButton: {
    borderColor: palette.action,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 34,
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  undoButtonText: {
    color: palette.action,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  resultLine: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingBottom: 16,
  },
  resultCount: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.8,
  },
  resultRule: { backgroundColor: palette.line, flex: 1, height: 1 },
  resultSyncMeta: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.4,
  },
  resultCode: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
  },
  conflictBanner: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.expense, 0.08),
    borderColor: withAlpha(palette.expense, 0.35),
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
  },
  conflictBannerText: {
    color: palette.text,
    flex: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
    lineHeight: lh(11, 15),
    minWidth: 0,
  },
  conflictButton: {
    alignItems: "center",
    borderColor: withAlpha(palette.expense, 0.45),
    borderCurve: "continuous",
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  conflictButtonText: {
    color: palette.expense,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  refreshBanner: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.expense, 0.06),
    borderColor: withAlpha(palette.expense, 0.3),
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
  },
  refreshBannerText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(11),
    lineHeight: lh(11, 15),
    minWidth: 0,
  },
  refreshRetry: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 12,
  },
  refreshRetryText: {
    color: palette.action,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
  },
  sectionHeader: {
    alignItems: "center",
    backgroundColor: palette.canvas,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 8,
    paddingTop: 16,
  },
  sectionDate: {
    color: palette.textMuted,
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
    letterSpacing: 0.4,
    marginRight: 12,
    textTransform: "uppercase",
  },
  sectionCount: {
    color: palette.textMuted,
    fontFamily: fonts.bodyBold,
    fontSize: fs(12),
    fontVariant: ["tabular-nums"],
  },
  stateWrap: { paddingHorizontal: 20, paddingTop: 10 },
  calendarPanel: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 20,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    marginHorizontal: 20,
    marginTop: 4,
    padding: 12,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.16 : 0.04,
    shadowRadius: 8,
  },
  weekdays: { flexDirection: "row", paddingVertical: 13 },
  weekday: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    textAlign: "center",
    width: "14.2857%",
  },
  calendarGrid: { flexDirection: "row", flexWrap: "wrap" },
  calendarCell: {
    alignItems: "center",
    borderColor: "transparent",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "flex-start",
    minHeight: 72,
    paddingVertical: 6,
    width: "14.2857%",
  },
  calendarCellSelected: {
    backgroundColor: withAlpha(palette.action, 0.1),
    borderColor: palette.action,
  },
  dayNumberWrap: {
    alignItems: "center",
    borderRadius: 999,
    justifyContent: "center",
    minHeight: 26,
    minWidth: 26,
    paddingHorizontal: 4,
  },
  todayNumberWrap: { backgroundColor: palette.action },
  dayNumber: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  selectedNumber: { color: palette.text },
  todayNumber: { color: palette.onAction },
  dayTotalWrap: {
    alignItems: "center",
    gap: 4,
    marginTop: 5,
    width: "100%",
  },
  daySignal: { height: 1, width: 15 },
  dayTotal: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(6),
    fontVariant: ["tabular-nums"],
    maxWidth: "94%",
  },
  emptyDaySignal: {
    backgroundColor: palette.line,
    height: 1,
    marginTop: 12,
    width: 8,
  },
  selectedHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginHorizontal: 20,
    minHeight: 58,
    paddingVertical: 10,
  },
  selectedLabel: {
    color: palette.textMuted,
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.65,
    marginRight: 12,
  },
  selectedCount: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    fontVariant: ["tabular-nums"],
  },
  selectedLedger: { marginHorizontal: 0 },
  selectedStateWrap: { paddingHorizontal: 20 },
});
