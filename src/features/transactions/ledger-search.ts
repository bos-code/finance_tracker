import {
  ALL_CATEGORIES,
  type Category,
} from "../../constants/categories.ts";
import {
  formatTransactionSourceLabel,
  type SyncState,
  type TransactionSource,
  type TransactionType,
} from "../../contracts/backend.ts";

export type LedgerFilter = "all" | "income" | "outflow" | "pending";
export type LedgerSearchRangePreset =
  | "month"
  | "last_3_months"
  | "last_12_months"
  | "custom";

export type LedgerSearchRange = {
  endDate: string;
  isMultiMonth: boolean;
  label: string;
  preset: LedgerSearchRangePreset;
  startDate: string;
};

export type SearchableTransaction = {
  account_id: string;
  amount: number;
  category_id: string;
  currency_code: string;
  id: string;
  note: string;
  source?: TransactionSource | string | null;
  sync_state: SyncState;
  transaction_date: string;
  type: TransactionType;
};

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function monthBounds(year: number, month: number) {
  const lastDay = new Date(year, month, 0).getDate();
  return {
    endDate: `${year}-${pad2(month)}-${pad2(lastDay)}`,
    startDate: `${year}-${pad2(month)}-01`,
  };
}

function shiftMonth(year: number, month: number, deltaMonths: number) {
  const date = new Date(year, month - 1 + deltaMonths, 1);
  return {
    month: date.getMonth() + 1,
    year: date.getFullYear(),
  };
}

function isIsoDate(value: string | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Resolves an inclusive ISO date range for single-month or multi-month search. */
export function resolveLedgerSearchRange(params: {
  customEndDate?: string;
  customStartDate?: string;
  preset: LedgerSearchRangePreset;
  referenceMonth: number;
  referenceYear: number;
}): LedgerSearchRange {
  const {
    customEndDate,
    customStartDate,
    preset,
    referenceMonth,
    referenceYear,
  } = params;

  const refBounds = monthBounds(referenceYear, referenceMonth);

  if (preset === "last_3_months") {
    const startRef = shiftMonth(referenceYear, referenceMonth, -2);
    const startBounds = monthBounds(startRef.year, startRef.month);
    return {
      endDate: refBounds.endDate,
      isMultiMonth: true,
      label: "Last 3 months",
      preset,
      startDate: startBounds.startDate,
    };
  }

  if (preset === "last_12_months") {
    const startRef = shiftMonth(referenceYear, referenceMonth, -11);
    const startBounds = monthBounds(startRef.year, startRef.month);
    return {
      endDate: refBounds.endDate,
      isMultiMonth: true,
      label: "Last 12 months",
      preset,
      startDate: startBounds.startDate,
    };
  }

  if (preset === "custom") {
    const startDate = isIsoDate(customStartDate)
      ? customStartDate
      : refBounds.startDate;
    const endDate = isIsoDate(customEndDate) ? customEndDate : refBounds.endDate;
    const [orderedStart, orderedEnd] =
      startDate <= endDate ? [startDate, endDate] : [endDate, startDate];
    return {
      endDate: orderedEnd,
      isMultiMonth: orderedStart.slice(0, 7) !== orderedEnd.slice(0, 7),
      label: `${orderedStart} to ${orderedEnd}`,
      preset,
      startDate: orderedStart,
    };
  }

  return {
    endDate: refBounds.endDate,
    isMultiMonth: false,
    label: "Active month",
    preset: "month",
    startDate: refBounds.startDate,
  };
}

/** Filters transactions by type/sync status, account ID, and free-text query. */
export function filterLedgerTransactions<T extends SearchableTransaction>(
  transactions: readonly T[],
  options: {
    accountId?: string | null;
    categoriesById?: Record<string, Category>;
    filter: LedgerFilter;
    query: string;
  },
): T[] {
  const {
    accountId,
    categoriesById = ALL_CATEGORIES,
    filter,
    query,
  } = options;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filterByAccount = accountId && accountId !== "all" ? accountId : null;

  return transactions.filter((transaction) => {
    if (filterByAccount && transaction.account_id !== filterByAccount) {
      return false;
    }
    if (filter === "income" && transaction.type !== "Revenue") return false;
    if (filter === "outflow" && transaction.type !== "Expenditure") {
      return false;
    }
    if (filter === "pending" && transaction.sync_state === "synced") {
      return false;
    }
    if (!normalizedQuery) return true;

    const categoryLabel =
      categoriesById[transaction.category_id]?.label ??
      ALL_CATEGORIES[transaction.category_id]?.label ??
      transaction.category_id;
    const sourceLabel = formatTransactionSourceLabel(transaction.source);

    return [
      transaction.note,
      categoryLabel,
      transaction.type,
      String(transaction.amount),
      transaction.currency_code,
      sourceLabel,
      transaction.transaction_date,
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(normalizedQuery);
  });
}
