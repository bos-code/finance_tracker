import AsyncStorage from "@react-native-async-storage/async-storage";
import { Directory, Paths } from "expo-file-system";
import { Platform } from "react-native";

import { isUserScopedStorageKey } from "@/features/auth/account-deletion";

import {
  type BackendErrorCode,
  type TransactionRecord,
  type TransactionView,
  normalizeTransactionLifecycle,
  normalizeTransactionSource,
} from "@/contracts/backend";
import {
  applyTransactionQueueScope,
  atomicQueueAndCacheWrite,
  enqueuePendingOperation,
  migratePendingOpRecord,
  recoverAtomicWriteJournal,
  remapPendingTransactionId,
  resolveConflictOpAcceptServer,
  resolveConflictOpKeepLocal,
  type AtomicWriteEntry,
  type PendingCreate,
  type PendingDelete,
  type PendingOp,
  type PendingUpdate,
  type TransactionQueueScope,
} from "@/features/transactions/offline-queue";

const CACHE_VERSION = "v3";
const QUEUE_VERSION = "v2";
const CACHE_PREFIX = `@finance-tracker/offline/${CACHE_VERSION}/transactions`;
const MONTH_FETCHED_PREFIX = `@finance-tracker/offline/${CACHE_VERSION}/month-fetched`;
const YEAR_FETCHED_PREFIX = `@finance-tracker/offline/${CACHE_VERSION}/year-fetched`;
const QUEUE_PREFIX = `@finance-tracker/offline/${QUEUE_VERSION}/pending`;
const LAST_SYNCED_PREFIX = `@finance-tracker/offline/${CACHE_VERSION}/last-synced`;
const LEGACY_CACHE_PREFIX = "@finance-tracker/offline/v2/transactions";
const LEGACY_PENDING_OPS_KEY = "@offline_pending_ops";
const LEGACY_MIGRATION_PREFIX =
  `@finance-tracker/offline/${QUEUE_VERSION}/legacy-migrated`;

const locks = new Map<string, Promise<void>>();

function txCacheKey(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
) {
  return `${CACHE_PREFIX}/${userId}/${workspaceId}/${year}/${month}`;
}

function monthFetchedKey(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
) {
  return `${MONTH_FETCHED_PREFIX}/${userId}/${workspaceId}/${year}/${month}`;
}

function yearFetchedKey(
  userId: string,
  workspaceId: string,
  year: number,
) {
  return `${YEAR_FETCHED_PREFIX}/${userId}/${workspaceId}/${year}`;
}

function pendingOpsKey(userId: string) {
  return `${QUEUE_PREFIX}/${userId}`;
}

function journalKeyForUser(userId: string) {
  return `${QUEUE_PREFIX}/journal/${userId}`;
}

function lastSyncedKey(userId: string, workspaceId: string) {
  return `${LAST_SYNCED_PREFIX}/${userId}/${workspaceId}`;
}

function parseDateParts(date: string): [number, number] | null {
  const [year, month] = date.split("-").map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return [year, month];
}

async function withKeyLock<T>(key: string, task: () => Promise<T>) {
  const previous = locks.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  locks.set(key, tail);

  await previous;
  try {
    return await task();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

async function withOrderedLocks<T>(
  keys: string[],
  task: () => Promise<T>,
): Promise<T> {
  const uniqueKeys = [...new Set(keys)];
  const runAt = (index: number): Promise<T> => {
    if (index >= uniqueKeys.length) return task();
    return withKeyLock(uniqueKeys[index], () => runAt(index + 1));
  };
  return runAt(0);
}

function parseJsonArray(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function objectValue(value: unknown): Record<string, any> | null {
  return value != null && typeof value === "object"
    ? (value as Record<string, any>)
    : null;
}

function normalizeTransaction(value: unknown): TransactionView | null {
  const row = objectValue(value);
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.user_id !== "string" ||
    (row.type !== "Expenditure" && row.type !== "Revenue") ||
    typeof row.amount !== "number" ||
    typeof row.transaction_date !== "string"
  ) {
    return null;
  }

  const createdAt =
    typeof row.created_at === "string"
      ? row.created_at
      : new Date(0).toISOString();
  const isLocal = row.id.startsWith("local_") || row.id.startsWith("opt_");
  const syncState = [
    "local_only",
    "queued",
    "syncing",
    "synced",
    "failed",
    "conflict",
  ].includes(row.sync_state)
    ? row.sync_state
    : isLocal
      ? "queued"
      : "synced";

  return {
    id: row.id,
    user_id: row.user_id,
    workspace_id:
      typeof row.workspace_id === "string" ? row.workspace_id : "",
    account_id: typeof row.account_id === "string" ? row.account_id : "",
    type: row.type,
    amount: row.amount,
    note: typeof row.note === "string" ? row.note : "",
    category_id:
      typeof row.category_id === "string" ? row.category_id : "other",
    transaction_date: row.transaction_date,
    currency_code:
      typeof row.currency_code === "string" ? row.currency_code : "USD",
    base_currency_code:
      typeof row.base_currency_code === "string"
        ? row.base_currency_code
        : typeof row.currency_code === "string"
          ? row.currency_code
          : "USD",
    base_amount:
      typeof row.base_amount === "number" ? row.base_amount : row.amount,
    exchange_rate:
      typeof row.exchange_rate === "number" && row.exchange_rate > 0
        ? row.exchange_rate
        : 1,
    idempotency_key:
      typeof row.idempotency_key === "string" ? row.idempotency_key : null,
    lifecycle: normalizeTransactionLifecycle(row.lifecycle),
    source: normalizeTransactionSource(row.source),
    revision:
      typeof row.revision === "number" && row.revision > 0
        ? row.revision
        : 1,
    deleted_at: typeof row.deleted_at === "string" ? row.deleted_at : null,
    created_at: createdAt,
    updated_at:
      typeof row.updated_at === "string" ? row.updated_at : createdAt,
    sync_state: syncState,
    ...(typeof row.sync_error_code === "string"
      ? { sync_error_code: row.sync_error_code as BackendErrorCode }
      : {}),
  };
}

function dedupeTransactions(values: unknown[]): TransactionView[] {
  const byId = new Map<string, TransactionView>();
  for (const value of values) {
    const transaction = normalizeTransaction(value);
    if (transaction) byId.set(transaction.id, transaction);
  }
  return [...byId.values()].sort((left, right) =>
    `${right.transaction_date}-${right.created_at}`.localeCompare(
      `${left.transaction_date}-${left.created_at}`,
    ),
  );
}

async function readCachedMonthRaw(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
) {
  const key = txCacheKey(userId, workspaceId, year, month);
  const raw = await AsyncStorage.getItem(key);
  if (raw) return dedupeTransactions(parseJsonArray(raw));

  const legacyRaw = await AsyncStorage.getItem(
    `${LEGACY_CACHE_PREFIX}/${userId}/${year}/${month}`,
  );
  const migrated = dedupeTransactions(parseJsonArray(legacyRaw))
    .filter(
      (transaction) =>
        !transaction.workspace_id || transaction.workspace_id === workspaceId,
    )
    .map((transaction) => ({
      ...transaction,
      workspace_id: transaction.workspace_id || workspaceId,
    }));
  if (legacyRaw) await AsyncStorage.setItem(key, JSON.stringify(migrated));
  return migrated;
}

async function writeCachedMonthRaw(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
  transactions: TransactionView[],
) {
  await AsyncStorage.setItem(
    txCacheKey(userId, workspaceId, year, month),
    JSON.stringify(dedupeTransactions(transactions)),
  );
}

function visibleTransactions(transactions: TransactionView[]) {
  return transactions.filter(
    (transaction) =>
      transaction.lifecycle !== "deleted" ||
      transaction.sync_state === "failed" ||
      transaction.sync_state === "conflict",
  );
}

/** Stores a server snapshot without overwriting queued local changes. */
export async function setCachedTransactions(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
  transactions: TransactionView[],
): Promise<void> {
  const key = txCacheKey(userId, workspaceId, year, month);
  await withKeyLock(key, async () => {
    const current = await readCachedMonthRaw(
      userId,
      workspaceId,
      year,
      month,
    );
    const pending = current.filter(
      (transaction) => transaction.sync_state !== "synced",
    );
    const merged = new Map<string, TransactionView>(
      transactions.map((transaction) => [
        transaction.id,
        { ...transaction, sync_state: "synced" as const },
      ]),
    );
    for (const transaction of pending) merged.set(transaction.id, transaction);
    await writeCachedMonthRaw(
      userId,
      workspaceId,
      year,
      month,
      [...merged.values()],
    );
    await AsyncStorage.setItem(
      monthFetchedKey(userId, workspaceId, year, month),
      "1",
    );
  });
}

export async function hasMonthServerSnapshot(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
): Promise<boolean> {
  if (!userId || !workspaceId) return false;
  try {
    if (
      (await AsyncStorage.getItem(
        monthFetchedKey(userId, workspaceId, year, month),
      )) === "1"
    ) {
      return true;
    }
    const cached = await getCachedTransactions(userId, workspaceId, year, month);
    if (cached === null) return false;
    return (
      cached.length === 0 ||
      cached.some((transaction) => transaction.sync_state === "synced")
    );
  } catch {
    return false;
  }
}

export async function markYearCached(
  userId: string,
  workspaceId: string,
  year: number,
): Promise<void> {
  if (!userId || !workspaceId) return;
  await AsyncStorage.setItem(yearFetchedKey(userId, workspaceId, year), "1");
}

export async function isYearCached(
  userId: string,
  workspaceId: string,
  year: number,
): Promise<boolean> {
  if (!userId || !workspaceId) return false;
  try {
    if (
      (await AsyncStorage.getItem(yearFetchedKey(userId, workspaceId, year))) ===
      "1"
    ) {
      return true;
    }
    const months = await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        hasMonthServerSnapshot(userId, workspaceId, year, index + 1),
      ),
    );
    return months.every(Boolean);
  } catch {
    return false;
  }
}

export async function getCachedTransactions(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
): Promise<TransactionView[] | null> {
  try {
    await recoverAtomicWriteJournal(AsyncStorage, journalKeyForUser(userId));
    const key = txCacheKey(userId, workspaceId, year, month);
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      return visibleTransactions(dedupeTransactions(parseJsonArray(raw)));
    }
    const migrated = await readCachedMonthRaw(
      userId,
      workspaceId,
      year,
      month,
    );
    return migrated.length > 0 ? visibleTransactions(migrated) : null;
  } catch {
    return null;
  }
}

export async function getCachedTransactionsByYear(
  userId: string,
  workspaceId: string,
  year: number,
) {
  try {
    await recoverAtomicWriteJournal(AsyncStorage, journalKeyForUser(userId));
    const prefix = `${CACHE_PREFIX}/${userId}/${workspaceId}/${year}/`;
    const keys = (await AsyncStorage.getAllKeys()).filter((key) =>
      key.startsWith(prefix),
    );
    if (keys.length === 0) {
      const legacyPrefix = `${LEGACY_CACHE_PREFIX}/${userId}/${year}/`;
      const legacyKeys = (await AsyncStorage.getAllKeys()).filter((key) =>
        key.startsWith(legacyPrefix),
      );
      if (legacyKeys.length === 0) return [];
      for (const legacyKey of legacyKeys) {
        const month = Number(legacyKey.slice(legacyPrefix.length));
        if (Number.isInteger(month) && month >= 1 && month <= 12) {
          await readCachedMonthRaw(userId, workspaceId, year, month);
        }
      }
      return getCachedTransactionsByYear(userId, workspaceId, year);
    }
    const rows = await AsyncStorage.multiGet(keys);
    return visibleTransactions(
      dedupeTransactions(
        rows.flatMap(([, raw]) => parseJsonArray(raw)),
      ),
    );
  } catch {
    return [];
  }
}

export async function getCachedTransactionsInRange(
  userId: string,
  workspaceId: string,
  startDate: string,
  endDate: string,
): Promise<TransactionView[]> {
  try {
    await recoverAtomicWriteJournal(AsyncStorage, journalKeyForUser(userId));
    const startParts = parseDateParts(startDate.slice(0, 10));
    const endParts = parseDateParts(endDate.slice(0, 10));
    if (!startParts || !endParts) return [];

    const months: [number, number][] = [];
    let year = startParts[0];
    let month = startParts[1];
    while (
      year < endParts[0] ||
      (year === endParts[0] && month <= endParts[1])
    ) {
      months.push([year, month]);
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      if (months.length > 120) break;
    }

    const monthlyRows = await Promise.all(
      months.map(([y, m]) => getCachedTransactions(userId, workspaceId, y, m)),
    );

    return dedupeTransactions(
      monthlyRows.flatMap((rows) => rows ?? []),
    ).filter(
      (transaction) =>
        transaction.lifecycle !== "deleted" &&
        transaction.transaction_date >= startDate &&
        transaction.transaction_date <= endDate,
    );
  } catch {
    return [];
  }
}

export async function restoreQueuedDeleteInStore(
  userId: string,
  transaction: TransactionView,
): Promise<boolean> {
  const parts = parseDateParts(transaction.transaction_date);
  if (!parts || !transaction.workspace_id) return false;
  const [year, month] = parts;
  const queueKey = pendingOpsKey(userId);
  const cacheKey = txCacheKey(userId, transaction.workspace_id, year, month);

  return withOrderedLocks([queueKey, cacheKey], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const matchingDelete = currentQueue.find(
      (op) =>
        op.opType === "delete" &&
        op.payload.transactionId === transaction.id &&
        op.status !== "syncing" &&
        !op.dispatchedPayloadHash,
    );
    if (!matchingDelete) return false;

    const nextQueue = currentQueue.filter((op) => op.id !== matchingDelete.id);
    const currentCache = await readCachedMonthRaw(
      userId,
      transaction.workspace_id,
      year,
      month,
    );
    const restored: TransactionView = {
      ...transaction,
      deleted_at: null,
      lifecycle: "confirmed",
      sync_error_code: undefined,
      sync_state: transaction.id.startsWith("local_") ? "queued" : "synced",
    };
    const nextCache = dedupeTransactions([
      ...currentCache.filter((tx) => tx.id !== transaction.id),
      restored,
    ]);

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes: [
        { key: queueKey, value: JSON.stringify(nextQueue) },
        { key: cacheKey, value: JSON.stringify(nextCache) },
      ],
    });
    return true;
  });
}

export async function patchCachedMonth(
  userId: string,
  workspaceId: string,
  year: number,
  month: number,
  patch: (transactions: TransactionView[]) => TransactionView[],
): Promise<void> {
  const key = txCacheKey(userId, workspaceId, year, month);
  await withKeyLock(key, async () => {
    const current = await readCachedMonthRaw(
      userId,
      workspaceId,
      year,
      month,
    );
    await writeCachedMonthRaw(
      userId,
      workspaceId,
      year,
      month,
      patch(current),
    );
  });
}

export async function replaceCachedTransaction(
  userId: string,
  workspaceId: string,
  temporaryId: string,
  temporaryDate: string,
  saved: TransactionView,
) {
  const [oldYear, oldMonth] = temporaryDate.split("-").map(Number);
  const [newYear, newMonth] = saved.transaction_date.split("-").map(Number);
  const replacement = { ...saved, sync_error_code: undefined };

  if (oldYear === newYear && oldMonth === newMonth) {
    await patchCachedMonth(
      userId,
      workspaceId,
      oldYear,
      oldMonth,
      (transactions) => [
        ...transactions.filter(
          (transaction) =>
            transaction.id !== temporaryId && transaction.id !== saved.id,
        ),
        replacement,
      ],
    );
    return;
  }

  await patchCachedMonth(
    userId,
    workspaceId,
    oldYear,
    oldMonth,
    (transactions) =>
      transactions.filter(
        (transaction) =>
          transaction.id !== temporaryId && transaction.id !== saved.id,
      ),
  );
  await patchCachedMonth(
    userId,
    workspaceId,
    newYear,
    newMonth,
    (transactions) => [
      ...transactions.filter((transaction) => transaction.id !== saved.id),
      replacement,
    ],
  );
}

export async function setCachedTransactionSyncState(
  userId: string,
  workspaceId: string,
  transactionDate: string,
  transactionId: string,
  syncState: TransactionView["sync_state"],
  errorCode?: BackendErrorCode,
) {
  const [year, month] = transactionDate.split("-").map(Number);
  await patchCachedMonth(userId, workspaceId, year, month, (transactions) =>
    transactions.map((transaction) =>
      transaction.id === transactionId
        ? {
            ...transaction,
            sync_state: syncState,
            ...(errorCode == null
              ? { sync_error_code: undefined }
              : { sync_error_code: errorCode }),
          }
        : transaction,
    ),
  );
}

function stableLegacyKey(opType: string, id: string, createdAt: number) {
  return `legacy:${opType}:${id}:${createdAt}`.slice(0, 128).padEnd(16, "0");
}

function normalizePendingOperation(
  value: unknown,
  expectedUserId: string,
): PendingOp | null {
  const migrated = migratePendingOpRecord(value, { expectedUserId });
  if (!migrated) return null;
  if (migrated.idempotencyKey.length < 16) {
    return {
      ...migrated,
      idempotencyKey: stableLegacyKey(
        migrated.opType,
        migrated.id,
        migrated.createdAt,
      ),
    };
  }
  return migrated;
}

async function readPendingOpsUnlocked(userId: string): Promise<PendingOp[]> {
  await recoverAtomicWriteJournal(AsyncStorage, journalKeyForUser(userId));
  return parseJsonArray(await AsyncStorage.getItem(pendingOpsKey(userId)))
    .map((value) => normalizePendingOperation(value, userId))
    .filter((value): value is PendingOp => value != null)
    .sort((left, right) => left.createdAt - right.createdAt);
}

async function ensureLegacyMigrationUnlocked(userId: string) {
  const markerKey = `${LEGACY_MIGRATION_PREFIX}/${userId}`;
  const key = pendingOpsKey(userId);
  await recoverAtomicWriteJournal(AsyncStorage, journalKeyForUser(userId));

  if ((await AsyncStorage.getItem(markerKey)) === "1") return;

  const current = parseJsonArray(await AsyncStorage.getItem(key))
    .map((value) => normalizePendingOperation(value, userId))
    .filter((value): value is PendingOp => value != null);
  const legacy = parseJsonArray(
    await AsyncStorage.getItem(LEGACY_PENDING_OPS_KEY),
  )
    .map((value) => normalizePendingOperation(value, userId))
    .filter((value): value is PendingOp => value != null);
  const migrated = legacy.reduce(enqueuePendingOperation, current);

  await atomicQueueAndCacheWrite(AsyncStorage, {
    journalKey: journalKeyForUser(userId),
    writes: [
      { key, value: JSON.stringify(migrated) },
      { key: markerKey, value: "1" },
    ],
  });
}

async function mutatePendingOps(
  userId: string,
  mutate: (operations: PendingOp[]) => PendingOp[],
) {
  const key = pendingOpsKey(userId);
  return withKeyLock(key, async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const current = await readPendingOpsUnlocked(userId);
    const next = mutate(current);
    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes: [{ key, value: JSON.stringify(next) }],
    });
    return next;
  });
}

export async function getPendingOps(userId: string): Promise<PendingOp[]> {
  const key = pendingOpsKey(userId);
  return withKeyLock(key, async () => {
    await ensureLegacyMigrationUnlocked(userId);
    return readPendingOpsUnlocked(userId);
  });
}

export function scopePendingOps(
  userId: string,
  scope: TransactionQueueScope,
) {
  return mutatePendingOps(userId, (operations) =>
    operations.map((operation) =>
      applyTransactionQueueScope(operation, scope),
    ),
  );
}

export async function addPendingOp(userId: string, operation: PendingOp) {
  if (operation.userId !== userId) {
    throw new Error("Pending operation user does not match its queue owner.");
  }
  return mutatePendingOps(userId, (current) =>
    enqueuePendingOperation(current, operation),
  );
}

/**
 * Atomically appends a queued offline create operation and updates the month
 * cache behind a rollback journal so a crash/write failure leaves neither skewed.
 */
export async function enqueueCreateWithCache(
  userId: string,
  operation: PendingCreate,
  localTransaction: TransactionView,
): Promise<PendingOp[]> {
  if (operation.userId !== userId) {
    throw new Error("Pending operation user does not match its queue owner.");
  }

  const parts = parseDateParts(localTransaction.transaction_date);
  if (!parts) {
    return addPendingOp(userId, operation);
  }
  const [year, month] = parts;
  const queueKey = pendingOpsKey(userId);
  const cacheKey = txCacheKey(
    userId,
    localTransaction.workspace_id,
    year,
    month,
  );

  return withOrderedLocks([queueKey, cacheKey], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const nextQueue = enqueuePendingOperation(currentQueue, operation);
    const currentCache = await readCachedMonthRaw(
      userId,
      localTransaction.workspace_id,
      year,
      month,
    );
    const nextCache = dedupeTransactions([
      ...currentCache.filter(
        (transaction) => transaction.id !== localTransaction.id,
      ),
      localTransaction,
    ]);

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes: [
        { key: queueKey, value: JSON.stringify(nextQueue) },
        { key: cacheKey, value: JSON.stringify(nextCache) },
      ],
    });
    return nextQueue;
  });
}

/**
 * Atomically queues an offline update/delete operation together with its month
 * cache update(s) via the rollback journal.
 */
export async function enqueueMutationWithCache(
  userId: string,
  operation: PendingUpdate | PendingDelete,
  options: {
    transactionDate: string;
    updatedTransaction?: TransactionView;
    workspaceId: string;
  },
): Promise<PendingOp[]> {
  if (operation.userId !== userId) {
    throw new Error("Pending operation user does not match its queue owner.");
  }

  const oldParts = parseDateParts(options.transactionDate);
  const newParts = options.updatedTransaction
    ? parseDateParts(options.updatedTransaction.transaction_date)
    : null;

  if (!oldParts) {
    return addPendingOp(userId, operation);
  }

  const [oldYear, oldMonth] = oldParts;
  const oldCacheKey = txCacheKey(userId, options.workspaceId, oldYear, oldMonth);
  const newCacheKey = newParts
    ? txCacheKey(userId, options.workspaceId, newParts[0], newParts[1])
    : oldCacheKey;
  const cacheKeys =
    oldCacheKey === newCacheKey
      ? [oldCacheKey]
      : [oldCacheKey, newCacheKey].sort();
  const queueKey = pendingOpsKey(userId);

  return withOrderedLocks([queueKey, ...cacheKeys], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const nextQueue = enqueuePendingOperation(currentQueue, operation);
    const writes: AtomicWriteEntry[] = [
      { key: queueKey, value: JSON.stringify(nextQueue) },
    ];

    if (operation.opType === "delete") {
      const targetId = operation.payload.transactionId;
      const currentCache = await readCachedMonthRaw(
        userId,
        options.workspaceId,
        oldYear,
        oldMonth,
      );
      const removedLocalCreate =
        targetId.startsWith("local_") &&
        !nextQueue.some((item) => item.id === operation.id);
      const deletedAt = new Date().toISOString();
      const nextCache = dedupeTransactions(
        removedLocalCreate
          ? currentCache.filter((transaction) => transaction.id !== targetId)
          : currentCache.map((transaction) =>
              transaction.id === targetId
                ? {
                    ...transaction,
                    deleted_at: deletedAt,
                    lifecycle: "deleted",
                    sync_state: "queued",
                  }
                : transaction,
            ),
      );
      writes.push({ key: oldCacheKey, value: JSON.stringify(nextCache) });
    } else if (options.updatedTransaction && newParts) {
      const targetId = operation.payload.transactionId;
      const replacement = {
        ...options.updatedTransaction,
        sync_error_code: undefined,
      };
      if (oldCacheKey === newCacheKey) {
        const currentCache = await readCachedMonthRaw(
          userId,
          options.workspaceId,
          oldYear,
          oldMonth,
        );
        const nextCache = dedupeTransactions([
          ...currentCache.filter(
            (transaction) =>
              transaction.id !== targetId &&
              transaction.id !== replacement.id,
          ),
          replacement,
        ]);
        writes.push({ key: oldCacheKey, value: JSON.stringify(nextCache) });
      } else {
        const oldCache = await readCachedMonthRaw(
          userId,
          options.workspaceId,
          oldYear,
          oldMonth,
        );
        const newCache = await readCachedMonthRaw(
          userId,
          options.workspaceId,
          newParts[0],
          newParts[1],
        );
        writes.push({
          key: oldCacheKey,
          value: JSON.stringify(
            dedupeTransactions(
              oldCache.filter(
                (transaction) =>
                  transaction.id !== targetId &&
                  transaction.id !== replacement.id,
              ),
            ),
          ),
        });
        writes.push({
          key: newCacheKey,
          value: JSON.stringify(
            dedupeTransactions([
              ...newCache.filter(
                (transaction) => transaction.id !== replacement.id,
              ),
              replacement,
            ]),
          ),
        });
      }
    }

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes,
    });
    return nextQueue;
  });
}

/**
 * Atomically remaps dependent ops, removes the completed create op, and swaps
 * the temporary transaction with the permanent server row in the month cache.
 */
export async function completeCreateSyncWithCache(
  userId: string,
  operationId: string,
  temporaryId: string,
  temporaryDate: string,
  saved: TransactionView,
): Promise<PendingOp[]> {
  const oldParts = parseDateParts(temporaryDate);
  const newParts = parseDateParts(saved.transaction_date);
  const queueKey = pendingOpsKey(userId);
  const cacheKeys: string[] = [];

  if (oldParts) {
    cacheKeys.push(
      txCacheKey(userId, saved.workspace_id, oldParts[0], oldParts[1]),
    );
  }
  if (newParts) {
    cacheKeys.push(
      txCacheKey(userId, saved.workspace_id, newParts[0], newParts[1]),
    );
  }

  return withOrderedLocks([queueKey, ...cacheKeys.sort()], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const remapped = remapPendingTransactionId(
      currentQueue,
      temporaryId,
      saved.id,
    ).filter((operation) => operation.id !== operationId);

    const replacement = { ...saved, sync_error_code: undefined };
    const writes: AtomicWriteEntry[] = [
      { key: queueKey, value: JSON.stringify(remapped) },
    ];

    if (oldParts && newParts) {
      const oldKey = txCacheKey(
        userId,
        saved.workspace_id,
        oldParts[0],
        oldParts[1],
      );
      const newKey = txCacheKey(
        userId,
        saved.workspace_id,
        newParts[0],
        newParts[1],
      );
      if (oldKey === newKey) {
        const currentCache = await readCachedMonthRaw(
          userId,
          saved.workspace_id,
          oldParts[0],
          oldParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions([
              ...currentCache.filter(
                (transaction) =>
                  transaction.id !== temporaryId &&
                  transaction.id !== saved.id,
              ),
              replacement,
            ]),
          ),
        });
      } else {
        const oldCache = await readCachedMonthRaw(
          userId,
          saved.workspace_id,
          oldParts[0],
          oldParts[1],
        );
        const newCache = await readCachedMonthRaw(
          userId,
          saved.workspace_id,
          newParts[0],
          newParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions(
              oldCache.filter(
                (transaction) =>
                  transaction.id !== temporaryId &&
                  transaction.id !== saved.id,
              ),
            ),
          ),
        });
        writes.push({
          key: newKey,
          value: JSON.stringify(
            dedupeTransactions([
              ...newCache.filter((transaction) => transaction.id !== saved.id),
              replacement,
            ]),
          ),
        });
      }
    }

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes,
    });
    return remapped;
  });
}

/**
 * Atomically removes a completed update/delete op from the queue and updates
 * the corresponding month cache entry.
 */
export async function completeMutationSyncWithCache(
  userId: string,
  operationId: string,
  workspaceId: string,
  transactionDate: string,
  transactionId: string,
  mode: "delete" | "update",
  saved?: TransactionView,
): Promise<PendingOp[]> {
  const oldParts = parseDateParts(transactionDate);
  const newParts = saved ? parseDateParts(saved.transaction_date) : null;
  const queueKey = pendingOpsKey(userId);
  const cacheKeys: string[] = [];

  if (oldParts && workspaceId) {
    cacheKeys.push(txCacheKey(userId, workspaceId, oldParts[0], oldParts[1]));
  }
  if (newParts && workspaceId) {
    cacheKeys.push(txCacheKey(userId, workspaceId, newParts[0], newParts[1]));
  }

  return withOrderedLocks([queueKey, ...cacheKeys.sort()], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const nextQueue = currentQueue.filter(
      (operation) => operation.id !== operationId,
    );
    const writes: AtomicWriteEntry[] = [
      { key: queueKey, value: JSON.stringify(nextQueue) },
    ];

    if (mode === "delete" && oldParts && workspaceId) {
      const oldKey = txCacheKey(userId, workspaceId, oldParts[0], oldParts[1]);
      const currentCache = await readCachedMonthRaw(
        userId,
        workspaceId,
        oldParts[0],
        oldParts[1],
      );
      writes.push({
        key: oldKey,
        value: JSON.stringify(
          dedupeTransactions(
            currentCache.filter((transaction) => transaction.id !== transactionId),
          ),
        ),
      });
    } else if (mode === "update" && saved && oldParts && newParts && workspaceId) {
      const replacement = { ...saved, sync_error_code: undefined };
      const oldKey = txCacheKey(userId, workspaceId, oldParts[0], oldParts[1]);
      const newKey = txCacheKey(userId, workspaceId, newParts[0], newParts[1]);
      if (oldKey === newKey) {
        const currentCache = await readCachedMonthRaw(
          userId,
          workspaceId,
          oldParts[0],
          oldParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions([
              ...currentCache.filter(
                (transaction) =>
                  transaction.id !== transactionId &&
                  transaction.id !== replacement.id,
              ),
              replacement,
            ]),
          ),
        });
      } else {
        const oldCache = await readCachedMonthRaw(
          userId,
          workspaceId,
          oldParts[0],
          oldParts[1],
        );
        const newCache = await readCachedMonthRaw(
          userId,
          workspaceId,
          newParts[0],
          newParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions(
              oldCache.filter(
                (transaction) =>
                  transaction.id !== transactionId &&
                  transaction.id !== replacement.id,
              ),
            ),
          ),
        });
        writes.push({
          key: newKey,
          value: JSON.stringify(
            dedupeTransactions([
              ...newCache.filter(
                (transaction) => transaction.id !== replacement.id,
              ),
              replacement,
            ]),
          ),
        });
      }
    }

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes,
    });
    return nextQueue;
  });
}

function opCacheMeta(operation: PendingOp): {
  transactionDate: string;
  transactionId: string;
  workspaceId: string;
} {
  if (operation.opType === "create") {
    return {
      transactionDate: operation.payload.data.transaction_date,
      transactionId: operation.payload.tempId,
      workspaceId: operation.payload.data.workspace_id,
    };
  }
  return {
    transactionDate: operation.payload.transactionDate,
    transactionId: operation.payload.transactionId,
    workspaceId: operation.payload.workspaceId,
  };
}

/**
 * Resolves a conflicted op by accepting the server state: removes the op from
 * the pending queue and replaces/clears the cached month entry atomically.
 */
export async function resolveConflictAcceptServerInStore(
  userId: string,
  operationId: string,
): Promise<{ operation: PendingOp | null; operations: PendingOp[] }> {
  const queueKey = pendingOpsKey(userId);
  const currentSnapshot = await getPendingOps(userId);
  const target = currentSnapshot.find((item) => item.id === operationId);
  if (!target) {
    return { operation: null, operations: currentSnapshot };
  }

  const meta = opCacheMeta(target);
  const serverTx = target.conflictDetail?.serverTransaction ?? null;
  const oldParts = parseDateParts(meta.transactionDate);
  const serverParts = serverTx
    ? parseDateParts(serverTx.transaction_date)
    : null;
  const workspaceId = serverTx?.workspace_id || meta.workspaceId;

  const cacheKeys: string[] = [];
  if (workspaceId && oldParts) {
    cacheKeys.push(txCacheKey(userId, workspaceId, oldParts[0], oldParts[1]));
  }
  if (workspaceId && serverParts) {
    cacheKeys.push(
      txCacheKey(userId, workspaceId, serverParts[0], serverParts[1]),
    );
  }

  return withOrderedLocks([queueKey, ...cacheKeys.sort()], async () => {
    await ensureLegacyMigrationUnlocked(userId);
    const currentQueue = await readPendingOpsUnlocked(userId);
    const operation = currentQueue.find((item) => item.id === operationId) ?? null;
    if (!operation) {
      return { operation: null, operations: currentQueue };
    }

    const nextQueue = resolveConflictOpAcceptServer(currentQueue, operationId);
    const writes: AtomicWriteEntry[] = [
      { key: queueKey, value: JSON.stringify(nextQueue) },
    ];

    if (workspaceId && oldParts) {
      const oldKey = txCacheKey(userId, workspaceId, oldParts[0], oldParts[1]);
      if (serverTx) {
        const syncedServer: TransactionView = {
          ...serverTx,
          sync_error_code: undefined,
          sync_state: "synced",
        };
        const isDeletedOnServer = syncedServer.lifecycle === "deleted";
        if (serverParts) {
          const newKey = txCacheKey(
            userId,
            workspaceId,
            serverParts[0],
            serverParts[1],
          );
          if (oldKey === newKey) {
            const currentCache = await readCachedMonthRaw(
              userId,
              workspaceId,
              oldParts[0],
              oldParts[1],
            );
            const filtered = currentCache.filter(
              (tx) => tx.id !== meta.transactionId && tx.id !== syncedServer.id,
            );
            writes.push({
              key: oldKey,
              value: JSON.stringify(
                dedupeTransactions(
                  isDeletedOnServer ? filtered : [...filtered, syncedServer],
                ),
              ),
            });
          } else {
            const oldCache = await readCachedMonthRaw(
              userId,
              workspaceId,
              oldParts[0],
              oldParts[1],
            );
            const newCache = await readCachedMonthRaw(
              userId,
              workspaceId,
              serverParts[0],
              serverParts[1],
            );
            writes.push({
              key: oldKey,
              value: JSON.stringify(
                dedupeTransactions(
                  oldCache.filter(
                    (tx) =>
                      tx.id !== meta.transactionId && tx.id !== syncedServer.id,
                  ),
                ),
              ),
            });
            const filteredNew = newCache.filter(
              (tx) => tx.id !== syncedServer.id,
            );
            writes.push({
              key: newKey,
              value: JSON.stringify(
                dedupeTransactions(
                  isDeletedOnServer
                    ? filteredNew
                    : [...filteredNew, syncedServer],
                ),
              ),
            });
          }
        }
      } else if (operation.opType === "create") {
        const currentCache = await readCachedMonthRaw(
          userId,
          workspaceId,
          oldParts[0],
          oldParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions(
              currentCache.filter((tx) => tx.id !== meta.transactionId),
            ),
          ),
        });
      } else {
        const currentCache = await readCachedMonthRaw(
          userId,
          workspaceId,
          oldParts[0],
          oldParts[1],
        );
        writes.push({
          key: oldKey,
          value: JSON.stringify(
            dedupeTransactions(
              currentCache.map((tx) =>
                tx.id === meta.transactionId
                  ? {
                      ...tx,
                      sync_error_code: undefined,
                      sync_state: "synced" as const,
                    }
                  : tx,
              ),
            ),
          ),
        });
      }
    }

    await atomicQueueAndCacheWrite(AsyncStorage, {
      journalKey: journalKeyForUser(userId),
      writes,
    });
    return { operation, operations: nextQueue };
  });
}

/**
 * Resolves a conflicted op by keeping local changes: re-queues the op with a
 * fresh idempotency key and updated server revision, and marks cache "queued".
 */
export async function resolveConflictKeepLocalInStore(
  userId: string,
  operationId: string,
  options: {
    newIdempotencyKey: string;
    now?: number;
    serverRevision?: number | null;
  },
): Promise<{ operation: PendingOp | null; operations: PendingOp[] }> {
  const queueKey = pendingOpsKey(userId);
  const currentSnapshot = await getPendingOps(userId);
  const target = currentSnapshot.find((item) => item.id === operationId);
  if (!target) {
    return { operation: null, operations: currentSnapshot };
  }

  const meta = opCacheMeta(target);
  const parts = parseDateParts(meta.transactionDate);
  const cacheKey =
    meta.workspaceId && parts
      ? txCacheKey(userId, meta.workspaceId, parts[0], parts[1])
      : null;

  return withOrderedLocks(
    cacheKey ? [queueKey, cacheKey] : [queueKey],
    async () => {
      await ensureLegacyMigrationUnlocked(userId);
      const currentQueue = await readPendingOpsUnlocked(userId);
      const existing =
        currentQueue.find((item) => item.id === operationId) ?? null;
      if (!existing) {
        return { operation: null, operations: currentQueue };
      }

      const updatedOp = resolveConflictOpKeepLocal(existing, {
        newIdempotencyKey: options.newIdempotencyKey,
        now: options.now ?? Date.now(),
        serverRevision: options.serverRevision,
      });
      const nextQueue = currentQueue.map((item) =>
        item.id === operationId ? updatedOp : item,
      );
      const writes: AtomicWriteEntry[] = [
        { key: queueKey, value: JSON.stringify(nextQueue) },
      ];

      if (cacheKey && parts && meta.workspaceId) {
        const currentCache = await readCachedMonthRaw(
          userId,
          meta.workspaceId,
          parts[0],
          parts[1],
        );
        writes.push({
          key: cacheKey,
          value: JSON.stringify(
            dedupeTransactions(
              currentCache.map((tx) =>
                tx.id === meta.transactionId
                  ? {
                      ...tx,
                      sync_error_code: undefined,
                      sync_state: "queued" as const,
                    }
                  : tx,
              ),
            ),
          ),
        });
      }

      await atomicQueueAndCacheWrite(AsyncStorage, {
        journalKey: journalKeyForUser(userId),
        writes,
      });
      return { operation: updatedOp, operations: nextQueue };
    },
  );
}

export async function updatePendingOp(
  userId: string,
  operationId: string,
  update: (operation: PendingOp) => PendingOp,
) {
  return mutatePendingOps(userId, (current) =>
    current.map((operation) =>
      operation.id === operationId ? update(operation) : operation,
    ),
  );
}

export async function removePendingOp(userId: string, operationId: string) {
  return mutatePendingOps(userId, (current) =>
    current.filter((operation) => operation.id !== operationId),
  );
}

export async function remapPendingTransaction(
  userId: string,
  temporaryId: string,
  serverId: string,
) {
  return mutatePendingOps(userId, (current) =>
    remapPendingTransactionId(current, temporaryId, serverId),
  );
}

export async function clearAllPendingOps(userId: string) {
  await withKeyLock(pendingOpsKey(userId), () =>
    AsyncStorage.removeItem(pendingOpsKey(userId)),
  );
}

export async function getPendingSummary(userId: string) {
  const operations = await getPendingOps(userId);
  return {
    conflict: operations.filter((operation) => operation.status === "conflict")
      .length,
    failed: operations.filter((operation) => operation.status === "failed")
      .length,
    queued: operations.filter((operation) => operation.status === "queued")
      .length,
    syncing: operations.filter((operation) => operation.status === "syncing")
      .length,
    total: operations.length,
  };
}

export async function getLastSyncedAt(
  userId: string,
  workspaceId: string,
): Promise<number | null> {
  if (!userId || !workspaceId) return null;
  try {
    const raw = await AsyncStorage.getItem(lastSyncedKey(userId, workspaceId));
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function setLastSyncedAt(
  userId: string,
  workspaceId: string,
  timestamp: number,
): Promise<void> {
  if (!userId || !workspaceId || !Number.isFinite(timestamp)) return;
  const key = lastSyncedKey(userId, workspaceId);
  await withKeyLock(key, () =>
    AsyncStorage.setItem(key, String(Math.round(timestamp))),
  );
}

/**
 * Purges all device-local AsyncStorage keys and staged receipt files owned by
 * a deleted account without touching other users' local queues or global UI state.
 */
export async function wipeLocalUserData(userId: string): Promise<void> {
  const trimmedId = userId.trim();
  if (!trimmedId) return;

  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const userKeys = allKeys.filter((key) =>
      isUserScopedStorageKey(key, trimmedId),
    );
    if (userKeys.length > 0) {
      await AsyncStorage.multiRemove(userKeys);
    }
  } catch {
    // Best-effort cleanup after confirmed server deletion.
  }

  if (Platform.OS !== "web") {
    try {
      const stagedDir = new Directory(Paths.document, "staged-receipts");
      if (stagedDir.exists) {
        stagedDir.delete();
      }
    } catch {
      // Best-effort file cleanup after confirmed server deletion.
    }
  }
}

export type CachedTransaction = TransactionRecord &
  Pick<TransactionView, "sync_state" | "sync_error_code">;
