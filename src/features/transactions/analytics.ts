import type {
  SyncState,
  TransactionLifecycle,
  TransactionRecord,
  TransactionType,
} from "@/contracts/backend";

import {
  fromMinorUnits,
  subtractAmountsExact,
  sumAmountsExact,
  toMinorUnits,
} from "../../utils/money.ts";

export type MonthSummary = {
  totalRevenue: number;
  totalExpenditure: number;
  remaining: number;
};

export type DailyTotal = {
  date: string;
  revenue: number;
  expenditure: number;
};

export type CategoryBreakdown = {
  category_id: string;
  total: number;
  percentage: number;
};

export type BaseCurrencyPartition<T extends TransactionRecord> = {
  included: T[];
  excludedCount: number;
};

export type ReportingTransactionCandidate = {
  amount: number;
  base_amount: number;
  base_currency_code: string;
  currency_code: string;
  deleted_at?: string | null;
  lifecycle?: TransactionLifecycle | string;
  sync_state?: SyncState;
  type: TransactionType;
};

export type ReportingPartition<T extends ReportingTransactionCandidate> = {
  confirmed: T[];
  excludedCurrencies: string[];
  excludedCurrencyCount: number;
  unsyncedLocalCount: number;
};

export type PartitionReportingOptions = {
  includeUnsynced?: boolean;
};

export type CacheCompletenessStatus =
  | "online"
  | "cached"
  | "cached_empty"
  | "partial_offline"
  | "uncached_offline";

export type PeriodCacheCompleteness = {
  isCacheComplete: boolean;
  isEmpty: boolean;
  isOfflineIncomplete: boolean;
  status: CacheCompletenessStatus;
};

export const TRANSACTION_PAGE_SIZE = 500;

function isDeletedCandidate(
  transaction: Pick<ReportingTransactionCandidate, "deleted_at" | "lifecycle">,
) {
  return (
    (transaction.deleted_at ?? null) !== null ||
    transaction.lifecycle === "deleted"
  );
}

function isSyncedCandidate(
  transaction: Pick<ReportingTransactionCandidate, "sync_state">,
) {
  return !("sync_state" in transaction) || transaction.sync_state === "synced";
}

/**
 * Partitions records for financial reporting:
 * - Excludes deleted records (`deleted_at !== null` or `lifecycle === "deleted"`)
 * - Excludes unsynced local records (`sync_state !== "synced"`) unless `includeUnsynced`
 * - Excludes records whose `base_currency_code` differs from `baseCurrencyCode`
 * - Normalizes `confirmed` amounts to `base_amount`
 */
export function partitionTransactionsForReporting<
  T extends ReportingTransactionCandidate,
>(
  transactions: readonly T[],
  baseCurrencyCode: string,
  options: PartitionReportingOptions = {},
): ReportingPartition<T> {
  const confirmed: T[] = [];
  const excludedCurrencies = new Set<string>();
  let excludedCurrencyCount = 0;
  let unsyncedLocalCount = 0;

  for (const transaction of transactions) {
    if (isDeletedCandidate(transaction)) continue;

    if (!isSyncedCandidate(transaction) && !options.includeUnsynced) {
      unsyncedLocalCount += 1;
      continue;
    }

    if (transaction.base_currency_code === baseCurrencyCode) {
      confirmed.push({ ...transaction, amount: transaction.base_amount } as T);
    } else {
      excludedCurrencyCount += 1;
      const currencyCode = (
        transaction.base_currency_code ||
        transaction.currency_code ||
        ""
      )
        .trim()
        .toUpperCase();
      if (currencyCode) excludedCurrencies.add(currencyCode);
    }
  }

  return {
    confirmed,
    excludedCurrencies: [...excludedCurrencies].sort(),
    excludedCurrencyCount,
    unsyncedLocalCount,
  };
}

/** Partitions records by matching reporting base currency and counts exclusions. */
export function partitionTransactionsForBaseCurrency<
  T extends TransactionRecord,
>(
  transactions: T[],
  baseCurrencyCode: string,
): BaseCurrencyPartition<T> {
  const included: T[] = [];
  let excludedCount = 0;

  for (const transaction of transactions) {
    if (isDeletedCandidate(transaction)) continue;
    if (transaction.base_currency_code === baseCurrencyCode) {
      included.push({ ...transaction, amount: transaction.base_amount } as T);
    } else {
      excludedCount += 1;
    }
  }

  return { excludedCount, included };
}

/** Converts only records whose stored base matches the requested reporting base. */
export function transactionsForBaseCurrency<T extends TransactionRecord>(
  transactions: T[],
  baseCurrencyCode: string,
): T[] {
  return partitionTransactionsForBaseCurrency(transactions, baseCurrencyCode)
    .included;
}

export function calcMonthSummary(
  transactions: readonly Pick<
    TransactionRecord,
    "amount" | "deleted_at" | "lifecycle" | "type"
  >[],
): MonthSummary {
  const revenues: number[] = [];
  const expenditures: number[] = [];

  for (const transaction of transactions) {
    if (isDeletedCandidate(transaction)) continue;
    if (transaction.type === "Revenue") {
      revenues.push(transaction.amount);
    } else {
      expenditures.push(transaction.amount);
    }
  }

  const totalRevenue = sumAmountsExact(revenues);
  const totalExpenditure = sumAmountsExact(expenditures);

  return {
    remaining: subtractAmountsExact(totalRevenue, totalExpenditure),
    totalExpenditure,
    totalRevenue,
  };
}

export function calcDailyTotals(
  transactions: readonly Pick<
    TransactionRecord,
    "amount" | "deleted_at" | "lifecycle" | "transaction_date" | "type"
  >[],
): Record<string, DailyTotal> {
  const minorTotals: Record<
    string,
    { date: string; expenditureMinor: number; revenueMinor: number }
  > = {};

  for (const transaction of transactions) {
    if (isDeletedCandidate(transaction)) continue;
    const dateKey = transaction.transaction_date.slice(0, 10);
    minorTotals[dateKey] ??= {
      date: dateKey,
      expenditureMinor: 0,
      revenueMinor: 0,
    };
    const minorAmount = toMinorUnits(transaction.amount);
    if (transaction.type === "Revenue") {
      minorTotals[dateKey].revenueMinor += minorAmount;
    } else {
      minorTotals[dateKey].expenditureMinor += minorAmount;
    }
  }

  const totals: Record<string, DailyTotal> = {};
  for (const [dateKey, entry] of Object.entries(minorTotals)) {
    totals[dateKey] = {
      date: entry.date,
      expenditure: fromMinorUnits(entry.expenditureMinor),
      revenue: fromMinorUnits(entry.revenueMinor),
    };
  }
  return totals;
}

export function calcCategoryBreakdown(
  transactions: readonly Pick<
    TransactionRecord,
    "amount" | "category_id" | "deleted_at" | "lifecycle" | "type"
  >[],
  type: TransactionType = "Expenditure",
): CategoryBreakdown[] {
  const categoryMinorTotals: Record<string, number> = {};
  let grandTotalMinor = 0;

  for (const transaction of transactions) {
    if (isDeletedCandidate(transaction)) continue;
    if (transaction.type !== type) continue;
    const minorAmount = toMinorUnits(transaction.amount);
    categoryMinorTotals[transaction.category_id] =
      (categoryMinorTotals[transaction.category_id] ?? 0) + minorAmount;
    grandTotalMinor += minorAmount;
  }

  return Object.entries(categoryMinorTotals)
    .map(([category_id, totalMinor]) => ({
      category_id,
      percentage:
        grandTotalMinor > 0 ? (totalMinor / grandTotalMinor) * 100 : 0,
      total: fromMinorUnits(totalMinor),
    }))
    .sort((left, right) => right.total - left.total);
}

/**
 * Distinguishes a genuinely empty cached period from an uncached/partial
 * offline period so offline screens never conflate missing cache with zero spend.
 */
export function assessPeriodCacheCompleteness(params: {
  cachedTransactions: readonly { sync_state?: SyncState }[] | null;
  hasServerSnapshot?: boolean;
  isOnline: boolean;
}): PeriodCacheCompleteness {
  const { cachedTransactions, hasServerSnapshot, isOnline } = params;
  if (isOnline) {
    return {
      isCacheComplete: true,
      isEmpty: (cachedTransactions?.length ?? 0) === 0,
      isOfflineIncomplete: false,
      status: "online",
    };
  }

  if (cachedTransactions === null) {
    return {
      isCacheComplete: false,
      isEmpty: false,
      isOfflineIncomplete: true,
      status: "uncached_offline",
    };
  }

  if (hasServerSnapshot === false) {
    return {
      isCacheComplete: false,
      isEmpty: false,
      isOfflineIncomplete: true,
      status: "partial_offline",
    };
  }

  const isEmpty = cachedTransactions.length === 0;
  return {
    isCacheComplete: true,
    isEmpty,
    isOfflineIncomplete: false,
    status: isEmpty ? "cached_empty" : "cached",
  };
}

/** Fetches all pages via `.range(from, to)` until the final short page. */
export async function fetchAllTransactionPages<T extends { id: string }>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize = TRANSACTION_PAGE_SIZE,
): Promise<T[]> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const seenIds = new Set<string>();
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const to = from + safePageSize - 1;
    const page = await fetchPage(from, to);
    for (const row of page) {
      if (!seenIds.has(row.id)) {
        seenIds.add(row.id);
        rows.push(row);
      }
    }
    if (page.length < safePageSize) break;
    from += safePageSize;
  }

  return rows;
}
