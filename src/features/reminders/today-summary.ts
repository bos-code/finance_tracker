import type {
  SyncState,
  TransactionLifecycle,
  TransactionType,
} from "@/contracts/backend";

import { subtractAmountsExact, sumAmountsExact } from "../../utils/money.ts";
import {
  partitionTransactionsForReporting,
  type ReportingTransactionCandidate,
} from "../transactions/analytics.ts";

export type TodayTransactionCandidate = ReportingTransactionCandidate & {
  transaction_date: string;
};

export type CalcTodaySummaryOptions = {
  isCacheComplete?: boolean;
  isError?: boolean;
};

export type TodaySummary = {
  baseCurrencyCode: string;
  confirmedCount: number;
  excludedCurrencies: string[];
  excludedCurrencyCount: number;
  hasIncompleteData: boolean;
  isCacheComplete: boolean;
  localDateKey: string;
  moneyIn: number;
  moneyOut: number;
  net: number;
  unsyncedLocalCount: number;
};

function isDeletedTransaction(
  transaction: Pick<TodayTransactionCandidate, "deleted_at" | "lifecycle">,
): boolean {
  return (
    (transaction.deleted_at ?? null) !== null ||
    transaction.lifecycle === "deleted"
  );
}

function isConfirmedLifecycle(
  lifecycle: TransactionLifecycle | string | undefined,
): boolean {
  return lifecycle === undefined || lifecycle === "confirmed";
}

/**
 * Computes Today's confirmed base-currency inflows and outflows for `localDateKey`.
 *
 * Only confirmed, non-deleted, synced transactions whose `base_currency_code` matches
 * `baseCurrencyCode` are summed. Uncached/error/partial cache states and excluded
 * currencies or unsynced local entries are flagged via `hasIncompleteData`.
 */
export function calcTodaySummary(
  transactions: readonly TodayTransactionCandidate[] | null | undefined,
  baseCurrencyCode: string,
  localDateKey: string,
  options: CalcTodaySummaryOptions = {},
): TodaySummary {
  const isCacheComplete =
    transactions != null &&
    options.isCacheComplete !== false &&
    options.isError !== true;

  if (!transactions) {
    return {
      baseCurrencyCode,
      confirmedCount: 0,
      excludedCurrencies: [],
      excludedCurrencyCount: 0,
      hasIncompleteData: true,
      isCacheComplete: false,
      localDateKey,
      moneyIn: 0,
      moneyOut: 0,
      net: 0,
      unsyncedLocalCount: 0,
    };
  }

  const todayConfirmedCandidates: TodayTransactionCandidate[] = [];
  for (const transaction of transactions) {
    if (transaction.transaction_date.slice(0, 10) !== localDateKey) continue;
    if (isDeletedTransaction(transaction)) continue;
    if (!isConfirmedLifecycle(transaction.lifecycle)) continue;
    todayConfirmedCandidates.push(transaction);
  }

  const partition = partitionTransactionsForReporting(
    todayConfirmedCandidates,
    baseCurrencyCode,
  );

  const inflows: number[] = [];
  const outflows: number[] = [];

  for (const transaction of partition.confirmed) {
    const type: TransactionType = transaction.type;
    if (type === "Revenue") {
      inflows.push(transaction.amount);
    } else {
      outflows.push(transaction.amount);
    }
  }

  const moneyIn = sumAmountsExact(inflows);
  const moneyOut = sumAmountsExact(outflows);
  const net = subtractAmountsExact(moneyIn, moneyOut);
  const hasIncompleteData =
    !isCacheComplete ||
    partition.excludedCurrencyCount > 0 ||
    partition.unsyncedLocalCount > 0;

  return {
    baseCurrencyCode,
    confirmedCount: partition.confirmed.length,
    excludedCurrencies: partition.excludedCurrencies,
    excludedCurrencyCount: partition.excludedCurrencyCount,
    hasIncompleteData,
    isCacheComplete,
    localDateKey,
    moneyIn,
    moneyOut,
    net,
    unsyncedLocalCount: partition.unsyncedLocalCount,
  };
}

export type { SyncState };
