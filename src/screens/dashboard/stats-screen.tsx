import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { PageHeading } from "@/components/finance/page-heading";
import { PeriodNavigator } from "@/components/finance/period-navigator";
import { SegmentedControl } from "@/components/finance/segmented-control";
import { StatePanel } from "@/components/finance/state-panel";
import { SummaryRail } from "@/components/finance/summary-rail";
import { Pressable } from "@/components/ui/pressable";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { resolveCategory } from "@/constants/categories";
import { useOffline } from "@/context/offline-context";
import { useTransactions } from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  calcCategoryBreakdown,
  calcMonthSummary,
  partitionTransactionsForReporting,
  type Transaction,
  type TransactionType,
} from "@/services/supabase/transaction-service";
import { useAppStore } from "@/store/use-app-store";
import { withAlpha } from "@/theme/colors";
import {
  formatCompactMoney,
  formatMoney,
  fromMinorUnits,
  toMinorUnits,
  type DisplayCurrency,
} from "@/utils/money";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useCallback, useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type PeriodMode = "month" | "year";

type TrendPoint = {
  accessibilityLabel: string;
  label: string;
  value: number;
};

const PERIOD_OPTIONS = [
  { label: "Month", value: "month" },
  { label: "Year", value: "year" },
] satisfies { label: string; value: PeriodMode }[];

const FLOW_OPTIONS = [
  { label: "Outflow", value: "Expenditure" },
  { label: "Income", value: "Revenue" },
] satisfies { label: string; value: TransactionType }[];

const CATEGORY_SIGNALS = [
  "signalAmber",
  "signalViolet",
  "signalCyan",
  "signalMoss",
] as const;

const EMPTY_TRANSACTIONS: Transaction[] = [];

function buildTrend(
  transactions: Transaction[],
  type: TransactionType,
  mode: PeriodMode,
  year: number,
  month: number,
): TrendPoint[] {
  const matching = transactions.filter((transaction) => transaction.type === type);

  if (mode === "year") {
    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const values = Array.from({ length: 12 }, () => 0);
    for (const transaction of matching) {
      const transactionMonth = Number(transaction.transaction_date.slice(5, 7));
      if (transactionMonth >= 1 && transactionMonth <= 12) {
        values[transactionMonth - 1] += toMinorUnits(transaction.amount);
      }
    }
    return values.map((minorValue, index) => ({
      accessibilityLabel: `${monthNames[index]} ${year}`,
      label: monthNames[index],
      value: fromMinorUnits(minorValue),
    }));
  }

  const daysInMonth = new Date(year, month, 0).getDate();
  const bucketCount = Math.ceil(daysInMonth / 7);
  const values = Array.from({ length: bucketCount }, () => 0);
  for (const transaction of matching) {
    const day = Number(transaction.transaction_date.slice(8, 10));
    const bucket = Math.min(Math.floor((day - 1) / 7), bucketCount - 1);
    if (bucket >= 0) values[bucket] += toMinorUnits(transaction.amount);
  }
  return values.map((minorValue, index) => {
    const startDay = index * 7 + 1;
    const endDay = Math.min(startDay + 6, daysInMonth);
    return {
      accessibilityLabel: `Days ${startDay} to ${endDay}`,
      label: `W${index + 1}`,
      value: fromMinorUnits(minorValue),
    };
  });
}

function SectionHeading({
  index,
  label,
}: {
  index: string;
  label: string;
}) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionIndex}>{index}</Text>
      <View style={styles.sectionRule} />
      <Text style={styles.sectionLabel}>{label}</Text>
    </View>
  );
}

function TrendStripes({
  accent,
  currency,
  data,
  isYearMode,
}: {
  accent: string;
  currency: DisplayCurrency;
  data: TrendPoint[];
  isYearMode: boolean;
}) {
  const { palette, fontScale: themeFontScale } = useTheme();
  const { width, fontScale: systemFontScale } = useWindowDimensions();
  const styles = useStyles(createStyles);
  const effectiveFontScale = Math.max(
    systemFontScale,
    themeFontScale,
    systemFontScale * themeFontScale,
  );
  const shouldScrollHorizontally =
    isYearMode && (width < 420 || effectiveFontScale > 1.2);
  const max = Math.max(...data.map((point) => point.value), 0);
  const scaleDenominator = Math.max(max, 1);

  const stripeItems = data.map((point) => {
    const height =
      point.value > 0 ? Math.max(4, (point.value / scaleDenominator) * 94) : 1;
    const isPeak = max > 0 && point.value === max;
    return (
      <View
        accessibilityLabel={`${point.accessibilityLabel}, ${formatMoney(point.value, currency)}`}
        accessible
        key={point.accessibilityLabel}
        style={[
          styles.trendItem,
          shouldScrollHorizontally ? styles.trendItemScrollable : null,
          shouldScrollHorizontally && effectiveFontScale >= 1.4
            ? styles.trendItemScrollableLarge
            : null,
        ]}>
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          numberOfLines={1}
          style={styles.trendAmount}>
          {point.value > 0 ? formatCompactMoney(point.value, currency) : "—"}
        </Text>
        <View style={styles.stripeTrack}>
          <View
            style={[
              styles.stripe,
              {
                backgroundColor: isPeak ? accent : palette.textQuiet,
                height,
              },
            ]}
          />
        </View>
        <Text numberOfLines={1} style={styles.trendLabel}>
          {point.label}
        </Text>
      </View>
    );
  });

  return (
    <View style={styles.trendPanel}>
      <View style={styles.trendGrid} pointerEvents="none">
        <View style={styles.trendGridLine} />
        <View style={styles.trendGridLine} />
        <View style={styles.trendGridLine} />
      </View>
      {shouldScrollHorizontally ? (
        <ScrollView
          contentContainerStyle={styles.trendRowScroll}
          horizontal
          showsHorizontalScrollIndicator={false}>
          {stripeItems}
        </ScrollView>
      ) : (
        <View style={styles.trendRow}>{stripeItems}</View>
      )}
    </View>
  );
}

export function StatsScreen() {
  const { palette, fontScale: themeFontScale, fs } = useTheme();
  const { fontScale: systemFontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isOnline } = useOffline();
  const { categoriesById } = useWorkspace();
  const styles = useStyles(createStyles);
  const currency = useAppStore((state) => state.currency);
  const [periodMode, setPeriodMode] = useState<PeriodMode>("month");
  const [flowType, setFlowType] =
    useState<TransactionType>("Expenditure");
  const [currentDate, setCurrentDate] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const effectiveFontScale = Math.max(
    systemFontScale,
    themeFontScale,
    systemFontScale * themeFontScale,
  );
  const stackCategoryAmount = effectiveFontScale >= 1.4;

  const year = currentDate.getFullYear();
  const calendarMonth = currentDate.getMonth() + 1;
  const queryMonth = periodMode === "month" ? calendarMonth : undefined;
  const previousDate = useMemo(
    () =>
      periodMode === "month"
        ? new Date(year, calendarMonth - 2, 1)
        : new Date(year - 1, 0, 1),
    [calendarMonth, periodMode, year],
  );
  const previousYear = previousDate.getFullYear();
  const previousMonth =
    periodMode === "month" ? previousDate.getMonth() + 1 : undefined;

  const currentQuery = useTransactions(year, queryMonth);
  const previousQuery = useTransactions(previousYear, previousMonth);
  const allTransactions = currentQuery.data ?? EMPTY_TRANSACTIONS;
  const allPreviousTransactions = previousQuery.data ?? EMPTY_TRANSACTIONS;
  const {
    confirmed: transactions,
    excludedCurrencies,
    excludedCurrencyCount: excludedCount,
    unsyncedLocalCount,
  } = useMemo(
    () => partitionTransactionsForReporting(allTransactions, currency.code),
    [allTransactions, currency.code],
  );
  const {
    confirmed: previousTransactions,
    excludedCurrencies: previousExcludedCurrencies,
    excludedCurrencyCount: previousExcludedCount,
  } = useMemo(
    () =>
      partitionTransactionsForReporting(
        allPreviousTransactions,
        currency.code,
      ),
    [allPreviousTransactions, currency.code],
  );

  const summary = useMemo(
    () => calcMonthSummary(transactions),
    [transactions],
  );
  const previousSummary = useMemo(
    () => calcMonthSummary(previousTransactions),
    [previousTransactions],
  );
  const breakdown = useMemo(
    () => calcCategoryBreakdown(transactions, flowType),
    [flowType, transactions],
  );
  const trend = useMemo(
    () =>
      buildTrend(transactions, flowType, periodMode, year, calendarMonth),
    [calendarMonth, flowType, periodMode, transactions, year],
  );

  const isOutflow = flowType === "Expenditure";
  const activeTotal = isOutflow
    ? summary.totalExpenditure
    : summary.totalRevenue;
  const previousTotal = isOutflow
    ? previousSummary.totalExpenditure
    : previousSummary.totalRevenue;
  const activeCount = transactions.filter(
    (transaction) => transaction.type === flowType,
  ).length;

  const comparison = useMemo(() => {
    if (previousQuery.isError) return "Prior-period comparison unavailable";
    if (previousQuery.isLoading) return "Reading prior-period baseline";
    if (previousTotal <= 0) return "No prior-period baseline";
    const change = ((activeTotal - previousTotal) / previousTotal) * 100;
    const sign = change > 0 ? "+" : change < 0 ? "−" : "";
    return `${sign}${Math.abs(change).toFixed(1)}% vs previous ${periodMode}`;
  }, [
    activeTotal,
    periodMode,
    previousQuery.isError,
    previousQuery.isLoading,
    previousTotal,
  ]);

  const periodLabel =
    periodMode === "month"
      ? currentDate.toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        })
      : String(year);
  const largestCategory = breakdown[0];
  const largestCategoryLabel = largestCategory
    ? resolveCategory(largestCategory.category_id, categoriesById).label
    : null;
  const flowLabel = isOutflow ? "outflow" : "income";
  const accent = isOutflow ? palette.signalAmber : palette.signalMoss;
  const activeTotalText = formatMoney(activeTotal, currency);
  const focusAmountSize =
    activeTotalText.length > 16
      ? fs(24)
      : activeTotalText.length > 13
        ? fs(28)
        : activeTotalText.length > 10
          ? fs(34)
          : fs(42);
  const isOfflineIncomplete = !isOnline && !currentQuery.isCacheComplete;
  const isOfflineEmptyIncomplete =
    isOfflineIncomplete && allTransactions.length === 0;
  const isOfflineEmptyCached =
    !isOnline && currentQuery.isCacheComplete && allTransactions.length === 0;
  const hasCachedError = allTransactions.length > 0 && currentQuery.isError;
  const allExcludedCurrencies = useMemo(
    () =>
      [
        ...new Set([...excludedCurrencies, ...previousExcludedCurrencies]),
      ].sort(),
    [excludedCurrencies, previousExcludedCurrencies],
  );

  const changeDate = useCallback(
    (offset: number) => {
      setCurrentDate((current) =>
        periodMode === "month"
          ? new Date(current.getFullYear(), current.getMonth() + offset, 1)
          : new Date(current.getFullYear() + offset, 0, 1),
      );
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [periodMode],
  );

  const choosePeriod = useCallback((nextMode: PeriodMode) => {
    setPeriodMode(nextMode);
    void Haptics.selectionAsync();
  }, []);

  const chooseFlow = useCallback((nextFlow: TransactionType) => {
    setFlowType(nextFlow);
    void Haptics.selectionAsync();
  }, []);

  const refresh = useCallback(() => {
    void Promise.all([currentQuery.refetch(), previousQuery.refetch()]);
  }, [currentQuery, previousQuery]);

  return (
    <Screen backgroundColor={palette.canvas} className="px-0">
      <SignalThreads intensity="quiet" />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 116 + insets.bottom },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            colors={[palette.textMuted]}
            onRefresh={refresh}
            refreshing={currentQuery.isRefetching || previousQuery.isRefetching}
            tintColor={palette.textMuted}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View style={styles.headingWrap}>
          <PageHeading
            description={`Read the pattern behind the ledger. Figures use only records stored in the ${currency.code} reporting base.`}
            eyebrow="ANALYSIS / PERSONAL"
            title="Insights"
          />
        </View>

        <SegmentedControl
          accessibilityLabel="Insight period"
          onChange={choosePeriod}
          options={PERIOD_OPTIONS}
          value={periodMode}
        />
        <PeriodNavigator
          label={periodLabel}
          onNext={() => changeDate(1)}
          onPrevious={() => changeDate(-1)}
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

        {excludedCount > 0 ||
        previousExcludedCount > 0 ||
        unsyncedLocalCount > 0 ? (
          <View accessibilityRole="alert" style={styles.exclusionWarning}>
            <MaterialCommunityIcons
              color={palette.warning}
              name="alert-circle-outline"
              size={16}
            />
            <Text style={styles.exclusionWarningText}>
              {[
                excludedCount > 0 && previousExcludedCount > 0
                  ? `${excludedCount} current-period and ${previousExcludedCount} prior-period entries (${allExcludedCurrencies.join(", ")}) excluded from ${currency.code} confirmed insights.`
                  : excludedCount > 0
                    ? `${excludedCount} ${excludedCount === 1 ? "historical entry" : "historical entries"} (${excludedCurrencies.join(", ")}) excluded from ${currency.code} confirmed insights.`
                    : previousExcludedCount > 0
                      ? `${previousExcludedCount} prior-period ${previousExcludedCount === 1 ? "entry" : "entries"} (${previousExcludedCurrencies.join(", ")}) excluded from the comparison baseline.`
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

        {isOfflineIncomplete && allTransactions.length > 0 ? (
          <View accessibilityRole="alert" style={styles.exclusionWarning}>
            <MaterialCommunityIcons
              color={palette.warning}
              name="cloud-off-outline"
              size={16}
            />
            <Text style={styles.exclusionWarningText}>
              Incomplete offline cache · {periodLabel} has not been fully
              fetched to this device.
            </Text>
          </View>
        ) : null}

        <View style={styles.flowControl}>
          <SegmentedControl
            accessibilityLabel="Insight flow type"
            onChange={chooseFlow}
            options={FLOW_OPTIONS}
            value={flowType}
          />
        </View>

        {currentQuery.isLoading ? (
          <StatePanel
            description="Calculating totals and distribution from your ledger."
            loading
            title="Building this view"
          />
        ) : isOfflineEmptyIncomplete ? (
          <StatePanel
            actionLabel="Retry"
            description={`This ${periodMode} has not been cached on this device yet. Reconnect to load complete insights for ${periodLabel}.`}
            onAction={refresh}
            title="Incomplete offline cache"
          />
        ) : isOfflineEmptyCached ? (
          <StatePanel
            description={`No entries were recorded in ${periodLabel}.`}
            title={`Empty ${periodMode}`}
          />
        ) : currentQuery.isError && allTransactions.length === 0 ? (
          <StatePanel
            actionLabel="Retry"
            description="The underlying entries remain unchanged."
            onAction={refresh}
            title="Insights unavailable"
          />
        ) : (
          <>
            {hasCachedError ? (
              <View accessibilityRole="alert" style={styles.errorBanner}>
                <MaterialCommunityIcons
                  color={palette.expense}
                  name="alert-circle-outline"
                  size={16}
                />
                <Text style={styles.errorBannerText}>
                  Showing cached ledger data. Refresh failed.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={refresh}
                  style={({ pressed }) => [
                    styles.errorBannerAction,
                    { opacity: pressed ? 0.58 : 1 },
                  ]}>
                  <Text style={styles.errorBannerActionText}>Retry</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.focusPanel}>
              <View style={[styles.focusSignal, { backgroundColor: accent }]} />
              <Text style={styles.focusEyebrow}>
                TOTAL {flowLabel.toLocaleUpperCase()} / {periodLabel.toLocaleUpperCase()}
              </Text>
              <Text
                accessibilityLabel={`Total ${flowLabel}, ${activeTotalText}`}
                adjustsFontSizeToFit={effectiveFontScale < 1.4}
                minimumFontScale={0.55}
                numberOfLines={effectiveFontScale >= 1.4 ? undefined : 1}
                style={[styles.focusAmount, { fontSize: focusAmountSize }]}>
                {activeTotalText}
              </Text>
              <View style={styles.focusMetaRow}>
                <Text style={styles.focusMeta}>
                  {activeCount} {activeCount === 1 ? "entry" : "entries"}
                </Text>
                <View style={styles.focusMetaRule} />
                <Text style={styles.focusMeta}>{comparison}</Text>
              </View>
            </View>

            <SectionHeading index="01" label="MOVEMENT" />
            {activeTotal > 0 ? (
              <TrendStripes
                accent={accent}
                currency={currency}
                data={trend}
                isYearMode={periodMode === "year"}
              />
            ) : (
              <StatePanel
                description={`Record ${flowLabel} in this period to reveal its movement.`}
                title="Not enough signal yet"
              />
            )}

            <SectionHeading index="02" label="DISTRIBUTION" />
            {breakdown.length === 0 ? (
              <StatePanel
                description={`There is no ${flowLabel} to rank for ${periodLabel}.`}
                title="No categories to compare"
              />
            ) : (
              <View style={styles.distributionPanel}>
                <View
                  accessibilityLabel={`${flowLabel} distribution by category`}
                  accessible
                  style={styles.distributionRail}>
                  {breakdown.map((item, index) => (
                    <View
                      key={item.category_id}
                      style={{
                        backgroundColor:
                          palette[CATEGORY_SIGNALS[index % CATEGORY_SIGNALS.length]],
                        flex: item.percentage,
                        minWidth: item.total > 0 ? 4 : 0,
                      }}
                    />
                  ))}
                </View>

                {breakdown.map((item, index) => {
                  const category = resolveCategory(
                    item.category_id,
                    categoriesById,
                  );
                  return (
                    <View key={item.category_id} style={styles.categoryRow}>
                      <Text style={styles.categoryRank}>
                        {(index + 1).toString().padStart(2, "0")}
                      </Text>
                      <View
                        style={[
                          styles.categorySignal,
                          {
                            backgroundColor:
                              palette[CATEGORY_SIGNALS[index % CATEGORY_SIGNALS.length]],
                          },
                        ]}
                      />
                      <View
                        style={[
                          styles.categoryCopy,
                          stackCategoryAmount ? styles.categoryCopyStacked : null,
                        ]}>
                        <Text style={styles.categoryName}>
                          {category.label}
                        </Text>
                        <Text style={styles.categoryShare}>
                          {item.percentage.toFixed(1)}% OF {flowLabel.toLocaleUpperCase()}
                        </Text>
                        {stackCategoryAmount ? (
                          <Text style={[styles.categoryAmount, styles.categoryAmountStacked]}>
                            {formatMoney(item.total, currency)}
                          </Text>
                        ) : null}
                      </View>
                      {!stackCategoryAmount ? (
                        <Text style={styles.categoryAmount}>
                          {formatMoney(item.total, currency)}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}

            <SectionHeading index="03" label="READOUT" />
            <View style={styles.readout}>
              <View style={styles.readoutThread} />
              <Text style={styles.readoutTitle}>What the ledger says</Text>
              {largestCategory && largestCategoryLabel ? (
                <Text style={styles.readoutBody}>
                  {largestCategoryLabel} is the largest {flowLabel} category at {largestCategory.percentage.toFixed(1)}%, or {formatMoney(largestCategory.total, currency)}.
                </Text>
              ) : (
                <Text style={styles.readoutBody}>
                  This period does not yet contain enough {flowLabel} to identify a leading category.
                </Text>
              )}
              <View style={styles.readoutDivider} />
              <Text style={styles.readoutBody}>
                {summary.remaining === 0
                  ? `Net movement is neutral at ${formatMoney(0, currency)} for ${periodLabel}.`
                  : `Net movement is ${summary.remaining > 0 ? "positive" : "negative"} by ${formatMoney(Math.abs(summary.remaining), currency)} for ${periodLabel}.`}
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  content: {
    alignSelf: "center",
    maxWidth: 720,
    paddingHorizontal: 20,
    width: "100%",
  },
  headingWrap: { marginBottom: -8 },
  flowControl: { marginBottom: 10, marginTop: 8 },
  exclusionWarning: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.warning, 0.08),
    borderColor: withAlpha(palette.warning, 0.35),
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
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
  errorBanner: {
    alignItems: "center",
    backgroundColor: withAlpha(palette.expense, 0.08),
    borderColor: withAlpha(palette.expense, 0.35),
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorBannerText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(11),
    lineHeight: lh(11, 16),
  },
  errorBannerAction: {
    borderBottomColor: palette.expense,
    borderBottomWidth: 1,
    paddingVertical: 2,
  },
  errorBannerActionText: {
    color: palette.expense,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  focusPanel: {
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    minHeight: 148,
    paddingBottom: 18,
    paddingTop: 14,
  },
  focusSignal: { height: 1, marginBottom: 12, width: 64 },
  focusEyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.75,
  },
  focusAmount: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(42),
    fontVariant: ["tabular-nums"],
    letterSpacing: -1,
    marginTop: 6,
  },
  focusMetaRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 12,
  },
  focusMeta: {
    color: palette.textQuiet,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(10),
  },
  focusMetaRule: { backgroundColor: palette.lineStrong, height: 1, width: 18 },
  sectionHeading: {
    alignItems: "center",
    flexDirection: "row",
    gap: 11,
    minHeight: 50,
  },
  sectionIndex: {
    color: palette.signalCyan,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
  },
  sectionRule: { backgroundColor: palette.lineStrong, height: 1, width: 28 },
  sectionLabel: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.9,
  },
  trendPanel: {
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    justifyContent: "flex-end",
    minHeight: 176,
    paddingTop: 8,
    position: "relative",
  },
  trendGrid: {
    bottom: 32,
    justifyContent: "space-between",
    left: 0,
    position: "absolute",
    right: 0,
    top: 28,
  },
  trendGridLine: { backgroundColor: withAlpha(palette.line, 0.7), height: 1 },
  trendRow: {
    alignItems: "flex-end",
    flexDirection: "row",
    justifyContent: "space-around",
    minHeight: 160,
  },
  trendRowScroll: {
    alignItems: "flex-end",
    flexDirection: "row",
    flexGrow: 1,
    justifyContent: "space-between",
    minHeight: 160,
  },
  trendItem: {
    alignItems: "center",
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 2,
  },
  trendItemScrollable: {
    flex: 0,
    flexGrow: 1,
    minWidth: 48,
    paddingHorizontal: 3,
  },
  trendItemScrollableLarge: {
    minWidth: 56,
  },
  trendAmount: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(6),
    fontVariant: ["tabular-nums"],
    marginBottom: 4,
    maxWidth: "100%",
    textAlign: "center",
  },
  stripeTrack: {
    alignItems: "center",
    height: 100,
    justifyContent: "flex-end",
    width: 16,
  },
  stripe: { borderRadius: 4, width: 8 },
  trendLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    marginTop: 8,
    textAlign: "center",
  },
  distributionPanel: {
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
  },
  distributionRail: {
    borderRadius: 4,
    flexDirection: "row",
    gap: 2,
    height: 8,
    marginBottom: 12,
    overflow: "hidden",
  },
  categoryRow: {
    alignItems: "center",
    borderTopColor: palette.line,
    borderTopWidth: 1,
    flexDirection: "row",
    minHeight: 70,
    paddingVertical: 12,
  },
  categoryRank: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    minWidth: 32,
  },
  categorySignal: {
    borderRadius: 1.5,
    height: 30,
    marginRight: 12,
    width: 3,
  },
  categoryCopy: { flex: 1, gap: 4, marginRight: 12, minWidth: 0 },
  categoryCopyStacked: { marginRight: 0 },
  categoryName: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
  },
  categoryShare: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.25,
  },
  categoryAmount: {
    color: palette.text,
    fontFamily: fonts.ledger,
    fontSize: fs(10),
    fontVariant: ["tabular-nums"],
    textAlign: "right",
  },
  categoryAmountStacked: {
    marginTop: 4,
    textAlign: "left",
  },
  readout: {
    backgroundColor: withAlpha(palette.tint, 0.025),
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  readoutThread: {
    backgroundColor: palette.signalViolet,
    height: 1,
    marginBottom: 18,
    width: 52,
  },
  readoutTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(21),
    marginBottom: 10,
  },
  readoutBody: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 19),
  },
  readoutDivider: {
    backgroundColor: palette.line,
    height: 1,
    marginVertical: 14,
  },
});
