import type {
  TransactionInsert,
  TransactionRecord,
  TransactionSource,
  TransactionType,
  TransactionUpdate,
  TransactionView,
} from "@/contracts/backend";
import {
  assessPeriodCacheCompleteness,
  fetchAllTransactionPages,
  TRANSACTION_PAGE_SIZE,
  type PeriodCacheCompleteness,
} from "@/features/transactions/analytics";
import { BackendError, toBackendError } from "@/services/backend/errors";
import {
  enqueueCreateWithCache,
  enqueueMutationWithCache,
  getCachedTransactions,
  getCachedTransactionsByYear,
  getCachedTransactionsInRange,
  hasMonthServerSnapshot,
  isYearCached,
  markYearCached,
  patchCachedMonth,
  replaceCachedTransaction,
  restoreQueuedDeleteInStore,
  setCachedTransactions,
} from "@/services/offline/offline-store";
import type {
  PendingCreate,
  PendingDelete,
  PendingUpdate,
  StagedReceiptAttachment,
} from "@/services/offline/pending-op";
import { multiplyByExchangeRate } from "@/utils/money";

import { supabaseClient } from "./supabase-client";

export type Transaction = TransactionView;
export type { TransactionInsert, TransactionType, TransactionUpdate };
export {
  assessPeriodCacheCompleteness,
  calcCategoryBreakdown,
  calcDailyTotals,
  calcMonthSummary,
  fetchAllTransactionPages,
  partitionTransactionsForBaseCurrency,
  partitionTransactionsForReporting,
  TRANSACTION_PAGE_SIZE,
  transactionsForBaseCurrency,
} from "@/features/transactions/analytics";
export type {
  BaseCurrencyPartition,
  CategoryBreakdown,
  DailyTotal,
  MonthSummary,
  PartitionReportingOptions,
  PeriodCacheCompleteness,
  ReportingPartition,
  ReportingTransactionCandidate,
} from "@/features/transactions/analytics";

type CreateOptions = {
  idempotencyKey?: string;
  isOnline?: boolean;
  pendingAttachment?: StagedReceiptAttachment;
  queueOnNetworkFailure?: boolean;
  source?: TransactionSource;
};

type WriteOptions = {
  current?: Transaction;
  expectedRevision?: number | null;
  idempotencyKey?: string;
  isOnline?: boolean;
  queueOnNetworkFailure?: boolean;
  transactionDate?: string;
  userId?: string;
  workspaceId?: string;
};

function transactionsTable() {
  return supabaseClient.from("transactions");
}

function randomToken() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function operationIdentity(operation: "create" | "delete" | "update") {
  const token = randomToken();
  return {
    id: `op_${operation}_${token}`,
    idempotencyKey: `transaction:${operation}:${token}`,
  };
}

export function generateTransactionIdempotencyKey(
  operation: "create" | "delete" | "update",
) {
  return operationIdentity(operation).idempotencyKey;
}

export async function fetchTransactionRecord(
  transactionId: string,
): Promise<TransactionRecord | null> {
  const { data, error } = await transactionsTable()
    .select("*")
    .eq("id", transactionId)
    .maybeSingle();

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? null;
}

function parseDateParts(date: string): [number, number] {
  const [year, month] = date.split("-").map(Number);
  return [year, month];
}

function toSyncedTransaction(row: TransactionRecord): Transaction {
  return { ...row, sync_state: "synced" };
}

function pendingBase(
  operation: "create" | "delete" | "update",
  userId: string,
  identity = operationIdentity(operation),
) {
  const now = Date.now();
  return {
    conflictDetail: null,
    createdAt: now,
    dispatchedAt: null,
    dispatchedPayloadHash: null,
    id: identity.id,
    idempotencyKey: identity.idempotencyKey,
    lastAttemptAt: null,
    lastError: null,
    nextRetryAt: 0,
    retryCount: 0,
    schemaVersion: 2 as const,
    status: "queued" as const,
    updatedAt: now,
    userId,
  };
}

async function mutateTransaction({
  data,
  expectedRevision,
  idempotencyKey,
  operation,
  source = "mobile_app",
  transactionId,
}: {
  data?: TransactionInsert | TransactionUpdate;
  expectedRevision?: number | null;
  idempotencyKey: string;
  operation: "create" | "delete" | "update";
  source?: TransactionSource;
  transactionId?: string | null;
}) {
  const scopedData = data as Partial<TransactionInsert> | undefined;
  const { data: saved, error } = await supabaseClient
    .rpc("mutate_transaction", {
      p_operation: operation,
      p_idempotency_key: idempotencyKey,
      p_transaction_id: transactionId ?? null,
      p_expected_revision: expectedRevision ?? null,
      p_type: data?.type ?? null,
      p_amount: data?.amount ?? null,
      p_note: data?.note ?? null,
      p_category_id: data?.category_id ?? null,
      p_transaction_date: data?.transaction_date ?? null,
      p_source: source,
      p_workspace_id: scopedData?.workspace_id ?? null,
      p_account_id: data?.account_id ?? null,
      p_currency_code: data?.currency_code ?? null,
      p_base_currency_code: scopedData?.base_currency_code ?? null,
      p_exchange_rate: data?.exchange_rate ?? null,
    })
    .single();

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  return toSyncedTransaction(saved);
}

async function createQueuedTransaction(
  data: TransactionInsert,
  identity: ReturnType<typeof operationIdentity>,
  source: TransactionSource,
  pendingAttachment?: StagedReceiptAttachment,
) {
  const createdAt = new Date().toISOString();
  const id = `local_${identity.id.slice(3)}`;
  const localTransaction: Transaction = {
    ...data,
    base_amount: multiplyByExchangeRate(data.amount, data.exchange_rate),
    created_at: createdAt,
    deleted_at: null,
    id,
    idempotency_key: identity.idempotencyKey,
    lifecycle: "confirmed",
    revision: 1,
    source,
    sync_state: "queued",
    updated_at: createdAt,
  };
  const operation: PendingCreate = {
    ...pendingBase("create", data.user_id, identity),
    opType: "create",
    payload: {
      data,
      ...(pendingAttachment ? { pendingAttachment } : {}),
      source,
      tempId: id,
    },
  };
  await enqueueCreateWithCache(data.user_id, operation, localTransaction);
  return localTransaction;
}

/** Creates a transaction immediately or durably queues the same mutation. */
export async function createTransaction(
  data: TransactionInsert,
  options: boolean | CreateOptions = true,
): Promise<Transaction> {
  const normalized =
    typeof options === "boolean" ? { isOnline: options } : options;
  const isOnline = normalized.isOnline ?? true;
  const source = normalized.source ?? "mobile_app";
  const generated = operationIdentity("create");
  const identity = {
    ...generated,
    idempotencyKey: normalized.idempotencyKey ?? generated.idempotencyKey,
  };

  if (!isOnline) {
    return createQueuedTransaction(
      data,
      identity,
      source,
      normalized.pendingAttachment,
    );
  }

  try {
    const saved = await mutateTransaction({
      data,
      idempotencyKey: identity.idempotencyKey,
      operation: "create",
      source,
    });
    const [year, month] = parseDateParts(saved.transaction_date);
    await patchCachedMonth(
      saved.user_id,
      saved.workspace_id,
      year,
      month,
      (transactions) => [
        ...transactions.filter((transaction) => transaction.id !== saved.id),
        saved,
      ],
    );
    return saved;
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_WRITE_FAILED");
    if (
      backendError.code === "NETWORK_UNAVAILABLE" &&
      normalized.queueOnNetworkFailure !== false
    ) {
      return createQueuedTransaction(
        data,
        identity,
        source,
        normalized.pendingAttachment,
      );
    }
    throw backendError;
  }
}

export async function deleteTransaction(
  id: string,
  options: WriteOptions = {},
): Promise<void> {
  const isOnline = options.isOnline ?? true;
  const generated = operationIdentity("delete");
  const identity = {
    ...generated,
    idempotencyKey: options.idempotencyKey ?? generated.idempotencyKey,
  };
  const userId = options.userId ?? options.current?.user_id;
  const workspaceId = options.workspaceId ?? options.current?.workspace_id;
  const transactionDate =
    options.transactionDate ?? options.current?.transaction_date;
  const expectedRevision =
    options.expectedRevision ?? options.current?.revision ?? null;

  const queueDelete = async () => {
    if (!userId || !workspaceId || !transactionDate) {
      throw new BackendError({
        code: "VALIDATION_FAILED",
        message: "Offline deletion needs the transaction owner and date.",
      });
    }
    const operation: PendingDelete = {
      ...pendingBase("delete", userId, identity),
      opType: "delete",
      payload: {
        expectedRevision,
        transactionDate,
        transactionId: id,
        workspaceId,
      },
    };
    await enqueueMutationWithCache(userId, operation, {
      transactionDate,
      workspaceId,
    });
  };

  if (!isOnline) return queueDelete();

  try {
    const saved = await mutateTransaction({
      expectedRevision,
      idempotencyKey: identity.idempotencyKey,
      operation: "delete",
      transactionId: id,
    });
    if (userId && workspaceId && transactionDate) {
      const [year, month] = parseDateParts(transactionDate);
      await patchCachedMonth(userId, workspaceId, year, month, (transactions) =>
        transactions.filter((transaction) => transaction.id !== saved.id),
      );
    }
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_WRITE_FAILED");
    if (
      backendError.code === "NETWORK_UNAVAILABLE" &&
      options.queueOnNetworkFailure !== false
    ) {
      await queueDelete();
      return;
    }
    throw backendError;
  }
}

export async function updateTransaction(
  id: string,
  data: TransactionUpdate,
  options: boolean | WriteOptions = true,
): Promise<Transaction> {
  const normalized =
    typeof options === "boolean" ? { isOnline: options } : options;
  const isOnline = normalized.isOnline ?? true;
  const generated = operationIdentity("update");
  const identity = {
    ...generated,
    idempotencyKey: normalized.idempotencyKey ?? generated.idempotencyKey,
  };
  const userId = normalized.userId ?? normalized.current?.user_id;
  const workspaceId =
    normalized.workspaceId ?? normalized.current?.workspace_id;
  const transactionDate =
    normalized.transactionDate ?? normalized.current?.transaction_date;
  const expectedRevision =
    normalized.expectedRevision ?? normalized.current?.revision ?? null;

  const queueUpdate = async () => {
    if (!userId || !workspaceId || !transactionDate || !normalized.current) {
      throw new BackendError({
        code: "VALIDATION_FAILED",
        message: "Offline editing needs the current transaction snapshot.",
      });
    }
    const operation: PendingUpdate = {
      ...pendingBase("update", userId, identity),
      opType: "update",
      payload: {
        data,
        expectedRevision,
        transactionDate,
        transactionId: id,
        workspaceId,
      },
    };
    const updated: Transaction = {
      ...normalized.current,
      ...data,
      sync_error_code: undefined,
      sync_state: "queued",
      updated_at: new Date().toISOString(),
    };
    await enqueueMutationWithCache(userId, operation, {
      transactionDate,
      updatedTransaction: updated,
      workspaceId,
    });
    return updated;
  };

  if (!isOnline) return queueUpdate();

  try {
    const saved = await mutateTransaction({
      data,
      expectedRevision,
      idempotencyKey: identity.idempotencyKey,
      operation: "update",
      transactionId: id,
    });
    if (userId && workspaceId && transactionDate) {
      await replaceCachedTransaction(
        userId,
        workspaceId,
        id,
        transactionDate,
        saved,
      );
    }
    return saved;
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_WRITE_FAILED");
    if (
      backendError.code === "NETWORK_UNAVAILABLE" &&
      normalized.queueOnNetworkFailure !== false
    ) {
      return queueUpdate();
    }
    throw backendError;
  }
}

export type TransactionsByMonthResult = {
  cacheCompleteness: PeriodCacheCompleteness;
  transactions: Transaction[];
};

export async function listTransactionsPaginated(params: {
  endDate: string;
  pageSize?: number;
  startDate: string;
  userId: string;
  workspaceId: string;
}): Promise<Transaction[]> {
  const {
    endDate,
    pageSize = TRANSACTION_PAGE_SIZE,
    startDate,
    userId,
    workspaceId,
  } = params;

  const rows = await fetchAllTransactionPages<TransactionRecord>(
    async (from, to) => {
      const { data, error } = await transactionsTable()
        .select("*")
        .eq("user_id", userId)
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .neq("lifecycle", "deleted")
        .gte("transaction_date", startDate)
        .lte("transaction_date", endDate)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
      return data ?? [];
    },
    pageSize,
  );

  return rows.map(toSyncedTransaction);
}

export async function getPeriodCacheCompleteness(
  userId: string,
  workspaceId: string,
  year: number,
  month?: number,
  isOnline = true,
): Promise<PeriodCacheCompleteness> {
  if (isOnline) {
    return assessPeriodCacheCompleteness({
      cachedTransactions: [],
      isOnline: true,
    });
  }

  if (month != null) {
    const cached = await getCachedTransactions(userId, workspaceId, year, month);
    const hasSnapshot =
      cached !== null
        ? await hasMonthServerSnapshot(userId, workspaceId, year, month)
        : false;
    return assessPeriodCacheCompleteness({
      cachedTransactions: cached,
      hasServerSnapshot: hasSnapshot,
      isOnline: false,
    });
  }

  const yearComplete = await isYearCached(userId, workspaceId, year);
  const cached = yearComplete
    ? await getCachedTransactionsByYear(userId, workspaceId, year)
    : null;
  return assessPeriodCacheCompleteness({
    cachedTransactions: cached,
    hasServerSnapshot: yearComplete,
    isOnline: false,
  });
}

/** Reads a month or year with cache completeness metadata. */
export async function getTransactionsByMonthWithStatus(
  userId: string,
  workspaceId: string,
  year: number,
  month?: number,
  isOnline = true,
): Promise<TransactionsByMonthResult> {
  if (!isOnline) {
    const transactions = month
      ? ((await getCachedTransactions(userId, workspaceId, year, month)) ?? [])
      : await getCachedTransactionsByYear(userId, workspaceId, year);
    const cacheCompleteness = await getPeriodCacheCompleteness(
      userId,
      workspaceId,
      year,
      month,
      false,
    );
    return { cacheCompleteness, transactions };
  }

  const pad = (value: number) => String(value).padStart(2, "0");
  const start = month ? `${year}-${pad(month)}-01` : `${year}-01-01`;
  const lastDay = month ? new Date(year, month, 0).getDate() : 31;
  const end = month
    ? `${year}-${pad(month)}-${pad(lastDay)}`
    : `${year}-12-31`;

  let transactions: Transaction[];
  try {
    transactions = await listTransactionsPaginated({
      endDate: end,
      startDate: start,
      userId,
      workspaceId,
    });
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_READ_FAILED");
    if (backendError.code === "NETWORK_UNAVAILABLE") {
      const cacheCompleteness = await getPeriodCacheCompleteness(
        userId,
        workspaceId,
        year,
        month,
        false,
      );
      if (month != null) {
        const cached = await getCachedTransactions(
          userId,
          workspaceId,
          year,
          month,
        );
        if (cached !== null) {
          return { cacheCompleteness, transactions: cached };
        }
      } else {
        const cached = await getCachedTransactionsByYear(
          userId,
          workspaceId,
          year,
        );
        if (cached.length > 0 || cacheCompleteness.isCacheComplete) {
          return { cacheCompleteness, transactions: cached };
        }
      }
    }
    throw backendError;
  }

  if (month) {
    await setCachedTransactions(
      userId,
      workspaceId,
      year,
      month,
      transactions,
    );
    const merged =
      (await getCachedTransactions(userId, workspaceId, year, month)) ??
      transactions;
    return {
      cacheCompleteness: assessPeriodCacheCompleteness({
        cachedTransactions: merged,
        hasServerSnapshot: true,
        isOnline: true,
      }),
      transactions: merged,
    };
  }

  const byMonth = new Map<number, Transaction[]>();
  for (let targetMonth = 1; targetMonth <= 12; targetMonth += 1) {
    byMonth.set(targetMonth, []);
  }
  for (const transaction of transactions) {
    const txMonth = parseDateParts(transaction.transaction_date)[1];
    const bucket = byMonth.get(txMonth);
    if (bucket) bucket.push(transaction);
  }
  await Promise.all(
    [...byMonth.entries()].map(([targetMonth, monthRows]) =>
      setCachedTransactions(userId, workspaceId, year, targetMonth, monthRows),
    ),
  );
  await markYearCached(userId, workspaceId, year);
  const yearTransactions = await getCachedTransactionsByYear(
    userId,
    workspaceId,
    year,
  );
  return {
    cacheCompleteness: assessPeriodCacheCompleteness({
      cachedTransactions: yearTransactions,
      hasServerSnapshot: true,
      isOnline: true,
    }),
    transactions: yearTransactions,
  };
}

/** Reads a month or year while preserving local work over server snapshots. */
export async function getTransactionsByMonth(
  userId: string,
  workspaceId: string,
  year: number,
  month?: number,
  isOnline = true,
): Promise<Transaction[]> {
  const result = await getTransactionsByMonthWithStatus(
    userId,
    workspaceId,
    year,
    month,
    isOnline,
  );
  return result.transactions;
}

/** Restores a soft-deleted transaction via RPC (preserving ID/receipts) or offline undo. */
export async function restoreTransaction(
  transaction: Transaction,
  options: { idempotencyKey?: string; isOnline?: boolean } = {},
): Promise<Transaction> {
  const isOnline = options.isOnline ?? true;
  const restoredPending = await restoreQueuedDeleteInStore(
    transaction.user_id,
    transaction,
  );
  if (restoredPending) {
    return {
      ...transaction,
      deleted_at: null,
      lifecycle: "confirmed",
      sync_error_code: undefined,
      sync_state: transaction.id.startsWith("local_") ? "queued" : "synced",
    };
  }

  const key =
    options.idempotencyKey ??
    `transaction:restore:${transaction.id}:${randomToken()}`.slice(0, 128);

  if (!isOnline || transaction.id.startsWith("local_")) {
    return createTransaction(
      {
        account_id: transaction.account_id,
        amount: transaction.amount,
        base_currency_code: transaction.base_currency_code,
        category_id: transaction.category_id,
        currency_code: transaction.currency_code,
        exchange_rate: transaction.exchange_rate,
        note: transaction.note,
        transaction_date: transaction.transaction_date,
        type: transaction.type,
        user_id: transaction.user_id,
        workspace_id: transaction.workspace_id,
      },
      {
        idempotencyKey: key,
        isOnline,
        source: transaction.source,
      },
    );
  }

  try {
    const { data: restored, error } = await supabaseClient
      .rpc("restore_transaction", {
        p_idempotency_key: key,
        p_transaction_id: transaction.id,
      })
      .single();
    if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
    const synced = toSyncedTransaction(restored);
    const [year, month] = parseDateParts(synced.transaction_date);
    await patchCachedMonth(
      synced.user_id,
      synced.workspace_id,
      year,
      month,
      (transactions) => [
        ...transactions.filter((item) => item.id !== synced.id),
        synced,
      ],
    );
    return synced;
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_WRITE_FAILED");
    if (backendError.code === "BACKEND_NOT_READY") {
      return createTransaction(
        {
          account_id: transaction.account_id,
          amount: transaction.amount,
          base_currency_code: transaction.base_currency_code,
          category_id: transaction.category_id,
          currency_code: transaction.currency_code,
          exchange_rate: transaction.exchange_rate,
          note: transaction.note,
          transaction_date: transaction.transaction_date,
          type: transaction.type,
          user_id: transaction.user_id,
          workspace_id: transaction.workspace_id,
        },
        {
          idempotencyKey: key,
          isOnline,
          source: transaction.source,
        },
      );
    }
    throw backendError;
  }
}

/** Searches transactions across an arbitrary multi-month date range cleanly. */
export async function listTransactionsInRange(params: {
  endDate: string;
  isOnline?: boolean;
  startDate: string;
  userId: string;
  workspaceId: string;
}): Promise<Transaction[]> {
  const { endDate, isOnline = true, startDate, userId, workspaceId } = params;
  const cached = await getCachedTransactionsInRange(
    userId,
    workspaceId,
    startDate,
    endDate,
  );
  if (!isOnline) {
    return cached;
  }

  try {
    const serverRows = await listTransactionsPaginated({
      endDate,
      startDate,
      userId,
      workspaceId,
    });
    const pendingLocal = cached.filter((tx) => tx.sync_state !== "synced");
    const merged = new Map<string, Transaction>();
    for (const row of serverRows) merged.set(row.id, row);
    for (const row of pendingLocal) {
      if (row.lifecycle !== "deleted") {
        merged.set(row.id, row);
      } else {
        merged.delete(row.id);
      }
    }
    return [...merged.values()].sort((left, right) =>
      `${right.transaction_date}-${right.created_at}`.localeCompare(
        `${left.transaction_date}-${left.created_at}`,
      ),
    );
  } catch (error) {
    const backendError = toBackendError(error, "TRANSACTION_READ_FAILED");
    if (backendError.code === "NETWORK_UNAVAILABLE") {
      return cached;
    }
    throw backendError;
  }
}
