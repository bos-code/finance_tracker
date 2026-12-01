import type {
  SyncState,
  TransactionLifecycle,
  TransactionType,
} from "@/contracts/backend";

import {
  displayCurrencyForCode,
  formatMoney,
  fromMinorUnits,
  toMinorUnits,
} from "../../utils/money.ts";
import { partitionTransactionsForReporting } from "./analytics.ts";

export type SmartDashboardTransactionCandidate = {
  id?: string;
  account_id?: string;
  amount: number;
  base_amount: number;
  base_currency_code: string;
  category_id: string;
  currency_code: string;
  deleted_at?: string | null;
  lifecycle?: TransactionLifecycle | string | null;
  merchant?: string | null;
  note?: string | null;
  sync_state?: SyncState;
  transaction_date: string;
  type: TransactionType;
};

export type SmartDashboardCategoryLabelMap = Record<string, string>;

export type SmartDashboardInput = {
  transactions: readonly SmartDashboardTransactionCandidate[];
  previousTransactions?: readonly SmartDashboardTransactionCandidate[];
  reconciledIds?: ReadonlySet<string> | readonly string[] | null;
  statementCoverageCount?: number | null;
  openingBalance?: number | null;
  baseCurrencyCode: string;
  periodMonth?: number | string;
  periodYear?: number;
  periodMode?: "month" | "year";
  categoryLabels?: SmartDashboardCategoryLabelMap;
  now?: Date | string;
};

export type CategoryMoMItem = {
  categoryId: string;
  current: number;
  previous: number;
  delta: number;
  deltaPercent: number | null;
  direction: "up" | "down" | "flat" | "new";
};

export type CategoryMoMReport = {
  isPartialMonth: boolean;
  comparableEndDay: number | null;
  currentPeriodLabel: string;
  previousPeriodLabel: string;
  items: CategoryMoMItem[];
};

export type TopMerchantItem = {
  normalizedKey: string;
  label: string;
  totalAmount: number;
  count: number;
  averageAmount: number;
  isAmbiguous: boolean;
  rawVariants: string[];
  categoryIds: string[];
};

export type RecurringCadence =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "yearly";

export type RecurringConfidence = "high" | "medium" | "low";

export type RecurringBillItem = {
  normalizedKey: string;
  label: string;
  categoryId: string;
  cadence: RecurringCadence;
  expectedAmount: number;
  amountRange: { min: number; max: number };
  occurrenceCount: number;
  lastDate: string;
  nextExpectedDate: string;
  confidence: RecurringConfidence;
  intervalsDays: number[];
  reason: string;
  reviewOnly: true;
};

export type UnusualTransactionItem = {
  transactionId: string;
  categoryId: string;
  amount: number;
  baselineMedian: number;
  multiplier: number;
  sampleCount: number;
  transactionDate: string;
  note: string;
  reason: string;
};

export type CashRunwayReport =
  | {
      status: "available";
      days: number;
      usableBalance: number;
      dailyAverageSpend: number;
    }
  | {
      status: "unavailable";
      days: null;
      usableBalance: number | null;
      reason: string;
    };

export type DailySpendAndRunwayReport = {
  elapsedDays: number;
  totalDaysInPeriod: number;
  totalSpend: number;
  dailyAverageSpend: number;
  projectedMonthEndSpend: number | null;
  isProjected: boolean;
  cashRunway: CashRunwayReport;
};

export type PeriodCashflowSummary = {
  income: number;
  spend: number;
  net: number;
  savingsRate: number | null;
  savingsRateStatus: "available" | "unavailable";
  savingsRateReason: string | null;
};

export type IncomeSpendSeriesPoint = {
  label: string;
  income: number;
  spend: number;
  net: number;
};

export type IncomeVsSpendTrendReport = {
  current: PeriodCashflowSummary;
  previous: PeriodCashflowSummary;
  incomeDeltaPercent: number | null;
  spendDeltaPercent: number | null;
  series: IncomeSpendSeriesPoint[];
};

export type ReconciliationHealthStatus =
  | "no_statement_coverage"
  | "no_transactions"
  | "healthy"
  | "partial";

export type ReconciliationHealthReport = {
  coverageKnown: boolean;
  eligibleCount: number;
  reconciledCount: number;
  unreconciledCount: number;
  reconciledRate: number | null;
  status: ReconciliationHealthStatus;
  notice: string;
};

export type SmartDashboardScopeReport = {
  baseCurrencyCode: string;
  confirmedCount: number;
  historyConfirmedCount: number;
  unconfirmedExcludedCount: number;
  unsyncedLocalCount: number;
  excludedCurrencyCount: number;
  excludedCurrencies: string[];
};

export type SmartDashboardMetrics = {
  scope: SmartDashboardScopeReport;
  categoryMoM: CategoryMoMReport;
  topMerchants: TopMerchantItem[];
  recurringBills: RecurringBillItem[];
  unusualTransactions: UnusualTransactionItem[];
  dailySpendAndRunway: DailySpendAndRunwayReport;
  incomeVsSpendTrend: IncomeVsSpendTrendReport;
  reconciliationHealth: ReconciliationHealthReport;
};

const AMBIGUOUS_MERCHANT_KEYS = new Set([
  "__unlabeled__",
  "cash",
  "credit",
  "debit",
  "expense",
  "misc",
  "miscellaneous",
  "n/a",
  "na",
  "none",
  "other",
  "payment",
  "pos",
  "purchase",
  "spending",
  "transfer",
  "unknown",
  "withdrawal",
]);

const UNUSUAL_MIN_SAMPLES = 3;
const UNUSUAL_MULTIPLIER_THRESHOLD = 2.5;
const UNUSUAL_MAD_MULTIPLIER = 3;
const UNUSUAL_MIN_EXCESS_MINOR = 100;
const RECURRING_MAX_AMOUNT_DEVIATION = 0.2;

type DateParts = {
  year: number;
  month: number;
  day: number;
};

function parseIsoDateParts(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  return { year, month, day };
}

function resolveNowDateParts(nowInput?: Date | string): DateParts {
  if (typeof nowInput === "string") {
    const parsed = parseIsoDateParts(nowInput);
    if (parsed) return parsed;
  }
  const date = nowInput instanceof Date ? nowInput : new Date();
  return {
    day: date.getDate(),
    month: date.getMonth() + 1,
    year: date.getFullYear(),
  };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function dayOfYear(parts: DateParts): number {
  let days = parts.day;
  for (let m = 1; m < parts.month; m += 1) {
    days += daysInMonth(parts.year, m);
  }
  return days;
}

function toUtcDayNumber(parts: DateParts): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000);
}

function formatDateParts(parts: DateParts): string {
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function addDays(parts: DateParts, deltaDays: number): string {
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return formatDateParts({
    day: utc.getUTCDate(),
    month: utc.getUTCMonth() + 1,
    year: utc.getUTCFullYear(),
  });
}

function addMonthsClamped(parts: DateParts, deltaMonths: number): string {
  const totalMonths = parts.year * 12 + (parts.month - 1) + deltaMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(parts.day, daysInMonth(targetYear, targetMonth));
  return formatDateParts({
    day: clampedDay,
    month: targetMonth,
    year: targetYear,
  });
}

function resolvePeriod(
  input: Pick<SmartDashboardInput, "periodMonth" | "periodYear" | "periodMode">,
  nowParts: DateParts,
): { mode: "month" | "year"; year: number; month: number } {
  const mode = input.periodMode ?? "month";
  if (typeof input.periodMonth === "string") {
    const match = /^(\d{4})-(\d{2})$/.exec(input.periodMonth.trim());
    if (match) {
      return {
        mode,
        month: Number(match[2]),
        year: input.periodYear ?? Number(match[1]),
      };
    }
  }
  const year = input.periodYear ?? nowParts.year;
  const month =
    typeof input.periodMonth === "number" ? input.periodMonth : nowParts.month;
  return { mode, month, year };
}

function previousMonthOf(year: number, month: number): { year: number; month: number } {
  if (month === 1) return { month: 12, year: year - 1 };
  return { month: month - 1, year };
}

function dedupeCandidates(
  primary: readonly SmartDashboardTransactionCandidate[],
  secondary: readonly SmartDashboardTransactionCandidate[] = [],
): SmartDashboardTransactionCandidate[] {
  const seenIds = new Set<string>();
  const combined: SmartDashboardTransactionCandidate[] = [];
  for (const row of [...primary, ...secondary]) {
    if (typeof row.id === "string" && row.id.length > 0) {
      if (seenIds.has(row.id)) continue;
      seenIds.add(row.id);
    }
    combined.push(row);
  }
  return combined;
}

function isConfirmedLifecycle(lifecycle: SmartDashboardTransactionCandidate["lifecycle"]): boolean {
  return lifecycle === undefined || lifecycle === null || lifecycle === "confirmed";
}

function isDeletedRow(row: SmartDashboardTransactionCandidate): boolean {
  return (row.deleted_at ?? null) !== null || row.lifecycle === "deleted";
}

function formatMerchantLabel(cleanedLower: string): string {
  return cleanedLower
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function normalizeMerchantDescriptor(
  merchant?: string | null,
  note?: string | null,
): {
  normalizedKey: string;
  label: string;
  isAmbiguous: boolean;
  rawText: string;
} {
  const rawText = (merchant ?? "").trim() || (note ?? "").trim();
  if (!rawText) {
    return {
      isAmbiguous: true,
      label: "Unlabeled",
      normalizedKey: "__unlabeled__",
      rawText: "",
    };
  }

  let cleaned = rawText
    .replace(/^(?:pos|card|debit|purchase|txn|ach|atm)\s*[/\-:]?\s+/i, "")
    .replace(/\s+#\s*\d+\b/gi, "")
    .replace(/\s*\*[a-z0-9]*\d[a-z0-9]*\b/gi, "")
    .replace(/\s+ref[:\s-]*[a-z0-9]+$/i, "")
    .replace(/\s+-\s*\d+$/i, "")
    .replace(/[*_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-/:.,]+|[\s\-/:.,]+$/g, "")
    .trim()
    .toLowerCase();

  if (!cleaned || !/[a-z0-9]/i.test(cleaned)) {
    return {
      isAmbiguous: true,
      label: "Unlabeled",
      normalizedKey: "__unlabeled__",
      rawText,
    };
  }

  const isAmbiguous = AMBIGUOUS_MERCHANT_KEYS.has(cleaned);
  return {
    isAmbiguous,
    label: formatMerchantLabel(cleaned),
    normalizedKey: cleaned,
    rawText,
  };
}

function medianSorted(sortedValues: readonly number[]): number {
  if (sortedValues.length === 0) return 0;
  const mid = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) {
    return sortedValues[mid];
  }
  return (sortedValues[mid - 1] + sortedValues[mid]) / 2;
}

function detectCadence(intervals: readonly number[]): {
  cadence: RecurringCadence;
  nextDate: (lastParts: DateParts) => string;
} | null {
  if (intervals.length === 0 || intervals.some((days) => days <= 0)) {
    return null;
  }

  const sorted = [...intervals].sort((a, b) => a - b);
  const median = medianSorted(sorted);

  if (median >= 6 && median <= 8 && intervals.every((d) => d >= 5 && d <= 9)) {
    return { cadence: "weekly", nextDate: (parts) => addDays(parts, 7) };
  }
  if (median >= 13 && median <= 15 && intervals.every((d) => d >= 12 && d <= 16)) {
    return { cadence: "biweekly", nextDate: (parts) => addDays(parts, 14) };
  }
  if (median >= 27 && median <= 32 && intervals.every((d) => d >= 26 && d <= 33)) {
    return {
      cadence: "monthly",
      nextDate: (parts) => addMonthsClamped(parts, 1),
    };
  }
  if (median >= 88 && median <= 93 && intervals.every((d) => d >= 85 && d <= 96)) {
    return {
      cadence: "quarterly",
      nextDate: (parts) => addMonthsClamped(parts, 3),
    };
  }
  if (median >= 360 && median <= 370 && intervals.every((d) => d >= 355 && d <= 375)) {
    return {
      cadence: "yearly",
      nextDate: (parts) => addMonthsClamped(parts, 12),
    };
  }
  return null;
}

function computeDeltaPercent(currentMinor: number, previousMinor: number): number | null {
  if (previousMinor <= 0) return null;
  return Number((((currentMinor - previousMinor) / previousMinor) * 100).toFixed(1));
}

function buildPeriodCashflowSummary(
  incomeMinor: number,
  spendMinor: number,
): PeriodCashflowSummary {
  const netMinor = incomeMinor - spendMinor;
  if (incomeMinor <= 0) {
    return {
      income: fromMinorUnits(incomeMinor),
      net: fromMinorUnits(netMinor),
      savingsRate: null,
      savingsRateReason: "No confirmed income recorded in this period.",
      savingsRateStatus: "unavailable",
      spend: fromMinorUnits(spendMinor),
    };
  }
  return {
    income: fromMinorUnits(incomeMinor),
    net: fromMinorUnits(netMinor),
    savingsRate: Number((((incomeMinor - spendMinor) / incomeMinor) * 100).toFixed(1)),
    savingsRateReason: null,
    savingsRateStatus: "available",
    spend: fromMinorUnits(spendMinor),
  };
}

function buildIncomeSpendSeries(
  rows: readonly SmartDashboardTransactionCandidate[],
  mode: "month" | "year",
  year: number,
  month: number,
): IncomeSpendSeriesPoint[] {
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
    const incomeBuckets = Array.from({ length: 12 }, () => 0);
    const spendBuckets = Array.from({ length: 12 }, () => 0);
    for (const row of rows) {
      const parts = parseIsoDateParts(row.transaction_date);
      if (!parts || parts.year !== year) continue;
      const minor = toMinorUnits(row.amount);
      if (row.type === "Revenue") incomeBuckets[parts.month - 1] += minor;
      else spendBuckets[parts.month - 1] += minor;
    }
    return monthNames.map((label, idx) => ({
      income: fromMinorUnits(incomeBuckets[idx]),
      label,
      net: fromMinorUnits(incomeBuckets[idx] - spendBuckets[idx]),
      spend: fromMinorUnits(spendBuckets[idx]),
    }));
  }

  const totalDays = daysInMonth(year, month);
  const bucketCount = Math.ceil(totalDays / 7);
  const incomeBuckets = Array.from({ length: bucketCount }, () => 0);
  const spendBuckets = Array.from({ length: bucketCount }, () => 0);

  for (const row of rows) {
    const parts = parseIsoDateParts(row.transaction_date);
    if (!parts || parts.year !== year || parts.month !== month) continue;
    const bucket = Math.min(Math.floor((parts.day - 1) / 7), bucketCount - 1);
    if (bucket < 0) continue;
    const minor = toMinorUnits(row.amount);
    if (row.type === "Revenue") incomeBuckets[bucket] += minor;
    else spendBuckets[bucket] += minor;
  }

  return Array.from({ length: bucketCount }, (_, idx) => ({
    income: fromMinorUnits(incomeBuckets[idx]),
    label: `W${idx + 1}`,
    net: fromMinorUnits(incomeBuckets[idx] - spendBuckets[idx]),
    spend: fromMinorUnits(spendBuckets[idx]),
  }));
}

export function buildSmartDashboardMetrics(
  input: SmartDashboardInput,
): SmartDashboardMetrics {
  const nowParts = resolveNowDateParts(input.now);
  const period = resolvePeriod(input, nowParts);
  const prevMonth = previousMonthOf(period.year, period.month);
  const priorYear = period.year - 1;
  const displayCurrency = displayCurrencyForCode(input.baseCurrencyCode);

  const deduped = dedupeCandidates(
    input.transactions,
    input.previousTransactions,
  );

  let unconfirmedExcludedCount = 0;
  const lifecycleEligible: (Omit<SmartDashboardTransactionCandidate, "lifecycle"> & {
    lifecycle?: TransactionLifecycle | string;
  })[] = [];
  for (const row of deduped) {
    if (!isDeletedRow(row) && !isConfirmedLifecycle(row.lifecycle)) {
      unconfirmedExcludedCount += 1;
      continue;
    }
    lifecycleEligible.push({
      ...row,
      lifecycle: row.lifecycle ?? undefined,
    });
  }

  const partitioned = partitionTransactionsForReporting(
    lifecycleEligible,
    input.baseCurrencyCode,
  );
  const confirmedHistory = partitioned.confirmed;

  const isInPeriod = (parts: DateParts | null): boolean => {
    if (!parts) return false;
    if (period.mode === "year") return parts.year === period.year;
    return parts.year === period.year && parts.month === period.month;
  };

  const isInPreviousPeriod = (parts: DateParts | null): boolean => {
    if (!parts) return false;
    if (period.mode === "year") return parts.year === priorYear;
    return parts.year === prevMonth.year && parts.month === prevMonth.month;
  };

  const currentPeriodRows: SmartDashboardTransactionCandidate[] = [];
  const previousPeriodRows: SmartDashboardTransactionCandidate[] = [];

  for (const row of confirmedHistory) {
    const parts = parseIsoDateParts(row.transaction_date);
    if (isInPeriod(parts)) currentPeriodRows.push(row);
    else if (isInPreviousPeriod(parts)) previousPeriodRows.push(row);
  }

  // 60. Category MoM with comparable day-range for partial current period
  const isCurrentPartialMonth =
    period.mode === "month" &&
    period.year === nowParts.year &&
    period.month === nowParts.month;
  const isCurrentPartialYear =
    period.mode === "year" && period.year === nowParts.year;

  const comparableEndDay = isCurrentPartialMonth ? nowParts.day : null;
  const currentComparableMap = new Map<string, number>();
  const previousComparableMap = new Map<string, number>();

  for (const row of currentPeriodRows) {
    if (row.type !== "Expenditure") continue;
    const parts = parseIsoDateParts(row.transaction_date);
    if (!parts) continue;
    if (comparableEndDay !== null && parts.day > comparableEndDay) continue;
    if (
      isCurrentPartialYear &&
      (parts.month > nowParts.month ||
        (parts.month === nowParts.month && parts.day > nowParts.day))
    ) {
      continue;
    }
    currentComparableMap.set(
      row.category_id,
      (currentComparableMap.get(row.category_id) ?? 0) + toMinorUnits(row.amount),
    );
  }

  for (const row of previousPeriodRows) {
    if (row.type !== "Expenditure") continue;
    const parts = parseIsoDateParts(row.transaction_date);
    if (!parts) continue;
    if (comparableEndDay !== null && parts.day > comparableEndDay) continue;
    if (
      isCurrentPartialYear &&
      (parts.month > nowParts.month ||
        (parts.month === nowParts.month && parts.day > nowParts.day))
    ) {
      continue;
    }
    previousComparableMap.set(
      row.category_id,
      (previousComparableMap.get(row.category_id) ?? 0) + toMinorUnits(row.amount),
    );
  }

  const allCategoryIds = new Set([
    ...currentComparableMap.keys(),
    ...previousComparableMap.keys(),
  ]);
  const momItems: CategoryMoMItem[] = [...allCategoryIds]
    .map((categoryId) => {
      const currentMinor = currentComparableMap.get(categoryId) ?? 0;
      const previousMinor = previousComparableMap.get(categoryId) ?? 0;
      const deltaMinor = currentMinor - previousMinor;
      const deltaPercent = computeDeltaPercent(currentMinor, previousMinor);
      let direction: CategoryMoMItem["direction"] = "flat";
      if (previousMinor === 0 && currentMinor > 0) direction = "new";
      else if (deltaMinor > 0) direction = "up";
      else if (deltaMinor < 0) direction = "down";

      return {
        categoryId,
        current: fromMinorUnits(currentMinor),
        delta: fromMinorUnits(deltaMinor),
        deltaPercent,
        direction,
        previous: fromMinorUnits(previousMinor),
      };
    })
    .sort((a, b) => {
      if (b.current !== a.current) return b.current - a.current;
      if (Math.abs(b.delta) !== Math.abs(a.delta)) {
        return Math.abs(b.delta) - Math.abs(a.delta);
      }
      return a.categoryId.localeCompare(b.categoryId);
    });

  const currentPeriodLabel =
    period.mode === "year"
      ? String(period.year)
      : formatDateParts({ day: 1, month: period.month, year: period.year }).slice(0, 7);
  const previousPeriodLabel =
    period.mode === "year"
      ? String(priorYear)
      : formatDateParts({ day: 1, month: prevMonth.month, year: prevMonth.year }).slice(0, 7);

  // 61. Top merchants / normalized descriptions in current period
  const merchantGroups = new Map<
    string,
    {
      label: string;
      isAmbiguous: boolean;
      totalMinor: number;
      count: number;
      rawVariants: Set<string>;
      categoryIds: Set<string>;
    }
  >();

  for (const row of currentPeriodRows) {
    if (row.type !== "Expenditure") continue;
    const norm = normalizeMerchantDescriptor(row.merchant, row.note);
    const existing = merchantGroups.get(norm.normalizedKey) ?? {
      categoryIds: new Set<string>(),
      count: 0,
      isAmbiguous: norm.isAmbiguous,
      label: norm.label,
      rawVariants: new Set<string>(),
      totalMinor: 0,
    };
    existing.totalMinor += toMinorUnits(row.amount);
    existing.count += 1;
    if (norm.rawText) existing.rawVariants.add(norm.rawText);
    existing.categoryIds.add(row.category_id);
    merchantGroups.set(norm.normalizedKey, existing);
  }

  const topMerchants: TopMerchantItem[] = [...merchantGroups.entries()]
    .map(([normalizedKey, group]) => ({
      averageAmount: fromMinorUnits(Math.round(group.totalMinor / group.count)),
      categoryIds: [...group.categoryIds].sort(),
      count: group.count,
      isAmbiguous: group.isAmbiguous,
      label: group.label,
      normalizedKey,
      rawVariants: [...group.rawVariants].sort(),
      totalAmount: fromMinorUnits(group.totalMinor),
    }))
    .sort((a, b) => {
      if (b.totalAmount !== a.totalAmount) return b.totalAmount - a.totalAmount;
      if (b.count !== a.count) return b.count - a.count;
      return a.normalizedKey.localeCompare(b.normalizedKey);
    });

  // 62. Recurring payment detection (review-only across confirmed expenditure history)
  const recurringPools = new Map<
    string,
    {
      label: string;
      items: {
        amountMinor: number;
        categoryId: string;
        date: string;
        parts: DateParts;
        dayNum: number;
      }[];
    }
  >();

  for (const row of confirmedHistory) {
    if (row.type !== "Expenditure") continue;
    const parts = parseIsoDateParts(row.transaction_date);
    if (!parts) continue;
    const norm = normalizeMerchantDescriptor(row.merchant, row.note);
    if (norm.normalizedKey === "__unlabeled__") continue;

    const pool = recurringPools.get(norm.normalizedKey) ?? {
      items: [],
      label: norm.label,
    };
    pool.items.push({
      amountMinor: toMinorUnits(row.amount),
      categoryId: row.category_id,
      date: formatDateParts(parts),
      dayNum: toUtcDayNumber(parts),
      parts,
    });
    recurringPools.set(norm.normalizedKey, pool);
  }

  const recurringBills: RecurringBillItem[] = [];
  for (const [normalizedKey, pool] of recurringPools.entries()) {
    if (pool.items.length < 2) continue;
    const sortedItems = [...pool.items].sort((a, b) => a.dayNum - b.dayNum);
    const intervals: number[] = [];
    for (let i = 1; i < sortedItems.length; i += 1) {
      intervals.push(sortedItems[i].dayNum - sortedItems[i - 1].dayNum);
    }

    const cadenceMatch = detectCadence(intervals);
    if (!cadenceMatch) continue;

    const amountsSorted = sortedItems
      .map((item) => item.amountMinor)
      .sort((a, b) => a - b);
    const medianAmountMinor = medianSorted(amountsSorted);
    if (medianAmountMinor <= 0) continue;

    const maxDeviationRatio = sortedItems.reduce((maxRatio, item) => {
      const ratio = Math.abs(item.amountMinor - medianAmountMinor) / medianAmountMinor;
      return Math.max(maxRatio, ratio);
    }, 0);

    if (maxDeviationRatio > RECURRING_MAX_AMOUNT_DEVIATION) continue;

    const confidence: RecurringConfidence =
      sortedItems.length >= 3 && maxDeviationRatio <= 0.05
        ? "high"
        : sortedItems.length >= 3 || maxDeviationRatio <= 0.05
          ? "medium"
          : "low";

    const latest = sortedItems[sortedItems.length - 1];
    const expectedAmount = fromMinorUnits(medianAmountMinor);
    const nextExpectedDate = cadenceMatch.nextDate(latest.parts);

    recurringBills.push({
      amountRange: {
        max: fromMinorUnits(amountsSorted[amountsSorted.length - 1]),
        min: fromMinorUnits(amountsSorted[0]),
      },
      cadence: cadenceMatch.cadence,
      categoryId: latest.categoryId,
      confidence,
      expectedAmount,
      intervalsDays: intervals,
      label: pool.label,
      lastDate: latest.date,
      nextExpectedDate,
      normalizedKey,
      occurrenceCount: sortedItems.length,
      reason: `${sortedItems.length} ${cadenceMatch.cadence} entries around ${formatMoney(expectedAmount, displayCurrency)} (last on ${latest.date})`,
      reviewOnly: true,
    });
  }

  recurringBills.sort((a, b) => {
    if (a.nextExpectedDate !== b.nextExpectedDate) {
      return a.nextExpectedDate.localeCompare(b.nextExpectedDate);
    }
    return b.expectedAmount - a.expectedAmount;
  });

  // 63. Unusual transactions (minimum sampleCount >= 3 in category, plain-language reason)
  const categorySamplesMinor = new Map<string, number[]>();
  for (const row of confirmedHistory) {
    if (row.type !== "Expenditure") continue;
    const list = categorySamplesMinor.get(row.category_id) ?? [];
    list.push(toMinorUnits(row.amount));
    categorySamplesMinor.set(row.category_id, list);
  }

  const unusualTransactions: UnusualTransactionItem[] = [];
  for (const row of currentPeriodRows) {
    if (row.type !== "Expenditure") continue;
    const samples = categorySamplesMinor.get(row.category_id);
    if (!samples || samples.length < UNUSUAL_MIN_SAMPLES) continue;

    const sortedSamples = [...samples].sort((a, b) => a - b);
    const baselineMedianMinor = medianSorted(sortedSamples);
    if (baselineMedianMinor <= 0) continue;

    const txMinor = toMinorUnits(row.amount);
    const excessMinor = txMinor - baselineMedianMinor;
    if (
      excessMinor < UNUSUAL_MIN_EXCESS_MINOR ||
      txMinor < baselineMedianMinor * UNUSUAL_MULTIPLIER_THRESHOLD
    ) {
      continue;
    }

    const deviationsSorted = sortedSamples
      .map((val) => Math.abs(val - baselineMedianMinor))
      .sort((a, b) => a - b);
    const madMinor = medianSorted(deviationsSorted);
    if (madMinor > 0 && excessMinor < madMinor * UNUSUAL_MAD_MULTIPLIER) {
      continue;
    }

    const multiplier = Number((txMinor / baselineMedianMinor).toFixed(1));
    const categoryLabel =
      input.categoryLabels?.[row.category_id] ?? row.category_id;
    const baselineMajor = fromMinorUnits(baselineMedianMinor);
    unusualTransactions.push({
      amount: fromMinorUnits(txMinor),
      baselineMedian: baselineMajor,
      categoryId: row.category_id,
      multiplier,
      note: (row.merchant ?? row.note ?? "").trim() || categoryLabel,
      reason: `${multiplier}x above your usual ${categoryLabel} baseline (${formatMoney(baselineMajor, displayCurrency)} median across ${samples.length} entries)`,
      sampleCount: samples.length,
      transactionDate: row.transaction_date.slice(0, 10),
      transactionId: row.id ?? `${row.transaction_date}:${row.category_id}:${txMinor}`,
    });
  }

  unusualTransactions.sort((a, b) => {
    if (b.multiplier !== a.multiplier) return b.multiplier - a.multiplier;
    return b.amount - a.amount;
  });

  // 64 & 65. Cashflow totals, daily average, projected period-end, cash runway
  let currentIncomeMinor = 0;
  let currentSpendMinor = 0;
  for (const row of currentPeriodRows) {
    const minor = toMinorUnits(row.amount);
    if (row.type === "Revenue") currentIncomeMinor += minor;
    else currentSpendMinor += minor;
  }

  let previousIncomeMinor = 0;
  let previousSpendMinor = 0;
  for (const row of previousPeriodRows) {
    const minor = toMinorUnits(row.amount);
    if (row.type === "Revenue") previousIncomeMinor += minor;
    else previousSpendMinor += minor;
  }

  const totalDaysInPeriod =
    period.mode === "year"
      ? isLeapYear(period.year)
        ? 366
        : 365
      : daysInMonth(period.year, period.month);

  let elapsedDays = totalDaysInPeriod;
  let isFuturePeriod = false;
  if (period.mode === "month") {
    if (
      period.year > nowParts.year ||
      (period.year === nowParts.year && period.month > nowParts.month)
    ) {
      elapsedDays = 0;
      isFuturePeriod = true;
    } else if (period.year === nowParts.year && period.month === nowParts.month) {
      elapsedDays = Math.max(1, nowParts.day);
    }
  } else if (period.year > nowParts.year) {
    elapsedDays = 0;
    isFuturePeriod = true;
  } else if (period.year === nowParts.year) {
    elapsedDays = Math.max(1, dayOfYear(nowParts));
  }

  const dailyAverageSpendMinor =
    elapsedDays > 0 ? Math.round(currentSpendMinor / elapsedDays) : 0;
  const dailyAverageSpend = fromMinorUnits(dailyAverageSpendMinor);
  const isProjected = !isFuturePeriod && elapsedDays > 0 && elapsedDays < totalDaysInPeriod;
  const projectedMonthEndSpend = isFuturePeriod
    ? null
    : isProjected
      ? fromMinorUnits(
          Math.round((currentSpendMinor / elapsedDays) * totalDaysInPeriod),
        )
      : fromMinorUnits(currentSpendMinor);

  let cashRunway: CashRunwayReport;
  if (
    input.openingBalance === null ||
    input.openingBalance === undefined ||
    !Number.isFinite(input.openingBalance) ||
    input.openingBalance <= 0
  ) {
    cashRunway = {
      days: null,
      reason: "Cash runway unavailable until account balance is set.",
      status: "unavailable",
      usableBalance: null,
    };
  } else {
    const openingMinor = toMinorUnits(input.openingBalance);
    const usableBalanceMinor = Math.max(
      0,
      openingMinor + currentIncomeMinor - currentSpendMinor,
    );
    const usableBalance = fromMinorUnits(usableBalanceMinor);
    if (dailyAverageSpendMinor <= 0) {
      cashRunway = {
        days: null,
        reason: "Not enough confirmed spending in this period to estimate cash runway.",
        status: "unavailable",
        usableBalance,
      };
    } else {
      const days = Math.floor(usableBalanceMinor / dailyAverageSpendMinor);
      cashRunway = {
        dailyAverageSpend,
        days,
        status: "available",
        usableBalance,
      };
    }
  }

  const dailySpendAndRunway: DailySpendAndRunwayReport = {
    cashRunway,
    dailyAverageSpend,
    elapsedDays,
    isProjected,
    projectedMonthEndSpend,
    totalDaysInPeriod,
    totalSpend: fromMinorUnits(currentSpendMinor),
  };

  // 65. Income vs spending trend & savings rate
  const incomeVsSpendTrend: IncomeVsSpendTrendReport = {
    current: buildPeriodCashflowSummary(currentIncomeMinor, currentSpendMinor),
    incomeDeltaPercent: computeDeltaPercent(currentIncomeMinor, previousIncomeMinor),
    previous: buildPeriodCashflowSummary(previousIncomeMinor, previousSpendMinor),
    series: buildIncomeSpendSeries(
      currentPeriodRows,
      period.mode,
      period.year,
      period.month,
    ),
    spendDeltaPercent: computeDeltaPercent(currentSpendMinor, previousSpendMinor),
  };

  // 66. Reconciliation health
  const reconciledSet =
    input.reconciledIds instanceof Set
      ? input.reconciledIds
      : new Set(input.reconciledIds ?? []);
  const eligibleCount = currentPeriodRows.length;
  let reconciledCount = 0;
  for (const row of currentPeriodRows) {
    if (row.id && reconciledSet.has(row.id)) {
      reconciledCount += 1;
    }
  }
  const unreconciledCount = eligibleCount - reconciledCount;
  const hasExplicitZeroCoverage = input.statementCoverageCount === 0;
  const coverageKnown = hasExplicitZeroCoverage
    ? false
    : (input.statementCoverageCount ?? 0) > 0 || reconciledCount > 0;

  let reconciliationHealth: ReconciliationHealthReport;
  if (!coverageKnown) {
    reconciliationHealth = {
      coverageKnown: false,
      eligibleCount,
      notice:
        "No statement covers this period yet. Import a bank statement to verify reconciliation.",
      reconciledCount: 0,
      reconciledRate: null,
      status: "no_statement_coverage",
      unreconciledCount: eligibleCount,
    };
  } else if (eligibleCount === 0) {
    reconciliationHealth = {
      coverageKnown: true,
      eligibleCount: 0,
      notice: "Statement coverage is present, with no confirmed entries in this period.",
      reconciledCount: 0,
      reconciledRate: null,
      status: "no_transactions",
      unreconciledCount: 0,
    };
  } else {
    const reconciledRate = Number(((reconciledCount / eligibleCount) * 100).toFixed(1));
    const status: ReconciliationHealthStatus =
      reconciledCount === eligibleCount ? "healthy" : "partial";
    reconciliationHealth = {
      coverageKnown: true,
      eligibleCount,
      notice: `${reconciledCount} of ${eligibleCount} confirmed entries matched to a statement.`,
      reconciledCount,
      reconciledRate,
      status,
      unreconciledCount,
    };
  }

  return {
    categoryMoM: {
      comparableEndDay,
      currentPeriodLabel,
      isPartialMonth: isCurrentPartialMonth,
      items: momItems,
      previousPeriodLabel,
    },
    dailySpendAndRunway,
    incomeVsSpendTrend,
    reconciliationHealth,
    recurringBills,
    scope: {
      baseCurrencyCode: input.baseCurrencyCode,
      confirmedCount: currentPeriodRows.length,
      excludedCurrencies: partitioned.excludedCurrencies,
      excludedCurrencyCount: partitioned.excludedCurrencyCount,
      historyConfirmedCount: confirmedHistory.length,
      unconfirmedExcludedCount,
      unsyncedLocalCount: partitioned.unsyncedLocalCount,
    },
    topMerchants,
    unusualTransactions,
  };
}
