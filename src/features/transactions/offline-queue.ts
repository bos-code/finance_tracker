import type {
  BackendErrorCode,
  ReceiptMimeType,
  SyncState,
  TransactionInsert,
  TransactionRecord,
  TransactionSource,
  TransactionType,
  TransactionUpdate,
} from "@/contracts/backend";

export type StagedReceiptAttachment = {
  fileName: string;
  localUri: string;
  mimeType: ReceiptMimeType;
  pageCount?: number | null;
  sha256: string;
  sizeBytes: number;
};

export type PendingOperationStatus = Extract<
  SyncState,
  "queued" | "syncing" | "failed" | "conflict"
>;

export type PendingOperationError = {
  at: number;
  code: BackendErrorCode;
  message: string;
};

export type ConflictDetail = {
  detectedAt: number;
  localSummary: string;
  serverTransaction: TransactionRecord | null;
};

type PendingOperationBase = {
  id: string;
  userId: string;
  idempotencyKey: string;
  status: PendingOperationStatus;
  retryCount: number;
  nextRetryAt: number;
  lastAttemptAt: number | null;
  lastError: PendingOperationError | null;
  createdAt: number;
  updatedAt: number;
  schemaVersion?: 1 | 2;
  dispatchedPayloadHash?: string | null;
  dispatchedAt?: number | null;
  conflictDetail?: ConflictDetail | null;
};

export type PendingCreate = PendingOperationBase & {
  opType: "create";
  payload: {
    data: TransactionInsert;
    pendingAttachment?: StagedReceiptAttachment;
    source: TransactionSource;
    tempId: string;
  };
};

export type PendingUpdate = PendingOperationBase & {
  opType: "update";
  payload: {
    data: TransactionUpdate;
    expectedRevision: number | null;
    transactionDate: string;
    transactionId: string;
    workspaceId: string;
  };
};

export type PendingDelete = PendingOperationBase & {
  opType: "delete";
  payload: {
    expectedRevision: number | null;
    transactionDate: string;
    transactionId: string;
    workspaceId: string;
  };
};

export type PendingOp = PendingCreate | PendingUpdate | PendingDelete;

export type TransactionQueueScope = {
  accountId: string;
  currencyCode: string;
  workspaceId: string;
};

export type KeyValueStorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  removeItem: (key: string) => Promise<void>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type AtomicWriteEntry = {
  key: string;
  value: string | null;
};

type JournalSnapshotEntry = {
  key: string;
  nextValue: string | null;
  previousValue: string | null;
};

type AtomicWriteJournal = {
  entries: JournalSnapshotEntry[];
  startedAt: number;
};

const VALID_TRANSACTION_SOURCES = new Set<string>([
  "mobile_app",
  "telegram",
  "whatsapp",
  "web_dashboard",
  "import",
  "statement_import",
  "system",
]);

function isFrozenOrSyncing(operation: PendingOp) {
  return operation.status === "syncing" || Boolean(operation.dispatchedPayloadHash);
}

/** Canonical 32-bit FNV-1a hash of a JSON payload with sorted object keys. */
export function stablePayloadHash(value: unknown): string {
  const canonical = JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v)
          .sort()
          .reduce<Record<string, unknown>>((acc, key) => {
            acc[key] = (v as Record<string, unknown>)[key];
            return acc;
          }, {})
      : v,
  );
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Locks an operation's payload hash and timestamp prior to network dispatch. */
export function freezeOperationForDispatch<T extends PendingOp>(
  op: T,
  now: number,
): T & {
  dispatchedAt: number;
  dispatchedPayloadHash: string;
  schemaVersion: 2;
} {
  if (op.dispatchedPayloadHash) {
    assertFrozenPayloadUnchanged(op, op);
  }
  const hash = op.dispatchedPayloadHash ?? stablePayloadHash(op.payload);
  return {
    ...op,
    dispatchedAt: op.dispatchedAt ?? now,
    dispatchedPayloadHash: hash,
    lastAttemptAt: now,
    schemaVersion: 2,
    status: "syncing",
    updatedAt: now,
  } as T & {
    dispatchedAt: number;
    dispatchedPayloadHash: string;
    schemaVersion: 2;
  };
}

/** Throws if a frozen operation's payload or idempotency key was mutated. */
export function assertFrozenPayloadUnchanged(
  frozen: PendingOp,
  candidate: PendingOp,
): void {
  if (!frozen.dispatchedPayloadHash) return;
  if (
    frozen.idempotencyKey !== candidate.idempotencyKey ||
    stablePayloadHash(candidate.payload) !== frozen.dispatchedPayloadHash
  ) {
    throw new Error(
      "Cannot alter payload or key of a frozen in-flight operation.",
    );
  }
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function fallbackLegacyKey(opType: string, id: string, createdAt: number) {
  return `legacy:${opType}:${id}:${createdAt}`.slice(0, 128).padEnd(16, "0");
}

function normalizeSource(value: unknown): TransactionSource {
  return typeof value === "string" && VALID_TRANSACTION_SOURCES.has(value)
    ? (value as TransactionSource)
    : "mobile_app";
}

function normalizeStatus(value: unknown): PendingOperationStatus {
  if (
    value === "queued" ||
    value === "syncing" ||
    value === "failed" ||
    value === "conflict"
  ) {
    return value;
  }
  return "queued";
}

function normalizeStagedAttachment(
  value: unknown,
): StagedReceiptAttachment | undefined {
  const row = objectValue(value);
  if (
    !row ||
    typeof row.localUri !== "string" ||
    !row.localUri.trim() ||
    typeof row.fileName !== "string" ||
    !row.fileName.trim() ||
    typeof row.mimeType !== "string" ||
    typeof row.sizeBytes !== "number" ||
    !Number.isFinite(row.sizeBytes) ||
    row.sizeBytes <= 0 ||
    typeof row.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/i.test(row.sha256)
  ) {
    return undefined;
  }
  if (
    row.mimeType !== "application/pdf" &&
    row.mimeType !== "image/jpeg" &&
    row.mimeType !== "image/png" &&
    row.mimeType !== "image/webp"
  ) {
    return undefined;
  }
  const pageCount =
    typeof row.pageCount === "number" && Number.isInteger(row.pageCount)
      ? row.pageCount
      : null;
  return {
    fileName: row.fileName,
    localUri: row.localUri,
    mimeType: row.mimeType,
    pageCount,
    sha256: row.sha256.toLowerCase(),
    sizeBytes: row.sizeBytes,
  };
}

function normalizeLastError(value: unknown): PendingOperationError | null {
  const row = objectValue(value);
  if (
    !row ||
    typeof row.at !== "number" ||
    typeof row.code !== "string" ||
    typeof row.message !== "string"
  ) {
    return null;
  }
  return {
    at: row.at,
    code: row.code as BackendErrorCode,
    message: row.message,
  };
}

function normalizeConflictDetail(value: unknown): ConflictDetail | null {
  const row = objectValue(value);
  if (
    !row ||
    typeof row.detectedAt !== "number" ||
    typeof row.localSummary !== "string"
  ) {
    return null;
  }
  const serverRow = objectValue(row.serverTransaction);
  return {
    detectedAt: row.detectedAt,
    localSummary: row.localSummary,
    serverTransaction: serverRow
      ? (serverRow as unknown as TransactionRecord)
      : null,
  };
}

/**
 * Migrates v1 (or legacy v0) pending operation records to schema v2 without
 * dropping queued/failed edits or losing their idempotency keys or status.
 */
export function migratePendingOpRecord(
  value: unknown,
  options?: { expectedUserId?: string; now?: number },
): PendingOp | null {
  const row = objectValue(value);
  const payload = objectValue(row?.payload);
  if (!row || !payload || typeof row.id !== "string") return null;

  const opType = row.opType;
  if (opType !== "create" && opType !== "update" && opType !== "delete") {
    return null;
  }

  const nestedCreateData = objectValue(payload.data);
  const createData =
    opType === "create" ? (nestedCreateData ?? payload) : null;
  const recordedUserId =
    typeof row.userId === "string" && row.userId.length > 0
      ? row.userId
      : typeof createData?.user_id === "string" && createData.user_id.length > 0
        ? createData.user_id
        : null;

  if (!recordedUserId) return null;
  if (options?.expectedUserId && recordedUserId !== options.expectedUserId) {
    return null;
  }

  const now = options?.now ?? Date.now();
  const createdAt = typeof row.createdAt === "number" ? row.createdAt : now;
  const rawKey =
    typeof row.idempotencyKey === "string" ? row.idempotencyKey.trim() : "";
  const idempotencyKey =
    rawKey.length > 0
      ? rawKey.slice(0, 128)
      : fallbackLegacyKey(opType, row.id, createdAt);

  const base: PendingOperationBase = {
    conflictDetail: normalizeConflictDetail(row.conflictDetail),
    createdAt,
    dispatchedAt:
      typeof row.dispatchedAt === "number" ? row.dispatchedAt : null,
    dispatchedPayloadHash:
      typeof row.dispatchedPayloadHash === "string" &&
      row.dispatchedPayloadHash.length > 0
        ? row.dispatchedPayloadHash
        : null,
    id: row.id,
    idempotencyKey,
    lastAttemptAt:
      typeof row.lastAttemptAt === "number" ? row.lastAttemptAt : null,
    lastError: normalizeLastError(row.lastError),
    nextRetryAt: typeof row.nextRetryAt === "number" ? row.nextRetryAt : 0,
    retryCount:
      typeof row.retryCount === "number" && row.retryCount >= 0
        ? row.retryCount
        : 0,
    schemaVersion: 2,
    status: normalizeStatus(row.status),
    updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : createdAt,
    userId: recordedUserId,
  };

  if (opType === "create") {
    if (
      !createData ||
      (createData.type !== "Expenditure" && createData.type !== "Revenue") ||
      typeof createData.amount !== "number" ||
      typeof createData.category_id !== "string" ||
      typeof createData.transaction_date !== "string"
    ) {
      return null;
    }

    const currencyCode =
      typeof createData.currency_code === "string"
        ? createData.currency_code
        : "";
    const baseCurrencyCode =
      typeof createData.base_currency_code === "string"
        ? createData.base_currency_code
        : currencyCode;

    const pendingAttachment = normalizeStagedAttachment(
      payload.pendingAttachment,
    );

    return {
      ...base,
      opType: "create",
      payload: {
        data: {
          account_id:
            typeof createData.account_id === "string"
              ? createData.account_id
              : "",
          amount: createData.amount,
          base_currency_code: baseCurrencyCode,
          category_id: createData.category_id,
          currency_code: currencyCode,
          exchange_rate:
            typeof createData.exchange_rate === "number"
              ? createData.exchange_rate
              : 0,
          note: typeof createData.note === "string" ? createData.note : "",
          transaction_date: createData.transaction_date,
          type: createData.type as TransactionType,
          user_id: recordedUserId,
          workspace_id:
            typeof createData.workspace_id === "string"
              ? createData.workspace_id
              : "",
        },
        ...(pendingAttachment ? { pendingAttachment } : {}),
        source: normalizeSource(payload.source),
        tempId: typeof payload.tempId === "string" ? payload.tempId : row.id,
      },
    };
  }

  if (typeof payload.transactionId !== "string") return null;
  const sharedPayload = {
    expectedRevision:
      typeof payload.expectedRevision === "number"
        ? payload.expectedRevision
        : null,
    transactionDate:
      typeof payload.transactionDate === "string"
        ? payload.transactionDate
        : "",
    transactionId: payload.transactionId,
    workspaceId:
      typeof payload.workspaceId === "string" ? payload.workspaceId : "",
  };

  if (opType === "update") {
    return {
      ...base,
      opType: "update",
      payload: {
        ...sharedPayload,
        data: (objectValue(payload.data) ?? {}) as TransactionUpdate,
      },
    };
  }

  return {
    ...base,
    opType: "delete",
    payload: sharedPayload,
  };
}

/** Adds Stage 3 scope to durable Stage 2 operations without altering frozen ops. */
export function applyTransactionQueueScope(
  operation: PendingOp,
  scope: TransactionQueueScope,
): PendingOp {
  if (operation.dispatchedPayloadHash) {
    return operation;
  }

  if (operation.opType === "create") {
    const currencyCode =
      operation.payload.data.currency_code || scope.currencyCode;
    const baseCurrencyCode =
      operation.payload.data.base_currency_code || scope.currencyCode;
    return {
      ...operation,
      payload: {
        ...operation.payload,
        data: {
          ...operation.payload.data,
          account_id: operation.payload.data.account_id || scope.accountId,
          base_currency_code: baseCurrencyCode,
          currency_code: currencyCode,
          exchange_rate:
            operation.payload.data.exchange_rate ||
            (currencyCode === baseCurrencyCode ? 1 : 0),
          workspace_id:
            operation.payload.data.workspace_id || scope.workspaceId,
        },
      },
    };
  }

  if (operation.opType === "update") {
    return {
      ...operation,
      payload: {
        ...operation.payload,
        workspaceId: operation.payload.workspaceId || scope.workspaceId,
      },
    };
  }

  return {
    ...operation,
    payload: {
      ...operation.payload,
      workspaceId: operation.payload.workspaceId || scope.workspaceId,
    },
  };
}

function referencesTransaction(operation: PendingOp, transactionId: string) {
  if (operation.opType === "create") {
    return operation.payload.tempId === transactionId;
  }
  return operation.payload.transactionId === transactionId;
}

/**
 * Adds an operation while collapsing work that has not reached the server.
 * Frozen or syncing operations are never mutated in place.
 */
export function enqueuePendingOperation(
  current: PendingOp[],
  next: PendingOp,
): PendingOp[] {
  if (current.some((operation) => operation.id === next.id)) return current;

  if (next.opType === "update") {
    const createIndex = current.findIndex(
      (operation) =>
        operation.opType === "create" &&
        operation.payload.tempId === next.payload.transactionId &&
        !isFrozenOrSyncing(operation),
    );
    if (createIndex >= 0) {
      return current.map((operation, index) =>
        index === createIndex && operation.opType === "create"
          ? {
              ...operation,
              payload: {
                ...operation.payload,
                data: { ...operation.payload.data, ...next.payload.data },
              },
              updatedAt: next.updatedAt,
            }
          : operation,
      );
    }

    const previousUpdateIndex = current.findIndex(
      (operation) =>
        operation.opType === "update" &&
        operation.payload.transactionId === next.payload.transactionId &&
        !isFrozenOrSyncing(operation),
    );
    if (previousUpdateIndex >= 0) {
      return current.map((operation, index) =>
        index === previousUpdateIndex && operation.opType === "update"
          ? {
              ...operation,
              conflictDetail: null,
              dispatchedAt: null,
              dispatchedPayloadHash: null,
              idempotencyKey: next.idempotencyKey,
              lastAttemptAt: null,
              lastError: null,
              nextRetryAt: 0,
              payload: {
                ...next.payload,
                data: { ...operation.payload.data, ...next.payload.data },
              },
              retryCount: 0,
              schemaVersion: 2,
              status: "queued",
              updatedAt: next.updatedAt,
            }
          : operation,
      );
    }
  }

  if (next.opType === "delete") {
    const pendingCreate = current.find(
      (operation) =>
        operation.opType === "create" &&
        operation.payload.tempId === next.payload.transactionId,
    );
    if (pendingCreate && !isFrozenOrSyncing(pendingCreate)) {
      return current.filter(
        (operation) =>
          !referencesTransaction(operation, next.payload.transactionId),
      );
    }

    const withoutSupersededWork = current.filter(
      (operation) =>
        !(
          !isFrozenOrSyncing(operation) &&
          operation.opType === "update" &&
          operation.payload.transactionId === next.payload.transactionId
        ) &&
        !(
          !isFrozenOrSyncing(operation) &&
          operation.opType === "delete" &&
          operation.payload.transactionId === next.payload.transactionId
        ),
    );
    return [...withoutSupersededWork, next];
  }

  return [...current, next].sort(
    (left, right) => left.createdAt - right.createdAt,
  );
}

export function remapPendingTransactionId(
  operations: PendingOp[],
  temporaryId: string,
  serverId: string,
): PendingOp[] {
  return operations.map((operation) => {
    if (operation.opType === "create") {
      return operation;
    }
    if (operation.payload.transactionId !== temporaryId) return operation;
    if (operation.dispatchedPayloadHash) return operation;

    if (operation.opType === "update") {
      return {
        ...operation,
        payload: { ...operation.payload, transactionId: serverId },
      };
    }

    return {
      ...operation,
      payload: { ...operation.payload, transactionId: serverId },
    };
  });
}

export function nextRetryTime(retryCount: number, now: number) {
  const baseDelay = 2_000;
  const maximumDelay = 5 * 60_000;
  return (
    now +
    Math.min(baseDelay * 2 ** Math.max(0, retryCount - 1), maximumDelay)
  );
}

export function isOperationDue(
  operation: PendingOp,
  now: number,
  force = false,
) {
  if (operation.status === "conflict") return false;
  return force || operation.nextRetryAt <= now;
}

async function applyStorageValue(
  storage: KeyValueStorageAdapter,
  key: string,
  value: string | null,
) {
  if (value === null) {
    await storage.removeItem(key);
    return;
  }
  await storage.setItem(key, value);
}

async function rollbackSnapshots(
  storage: KeyValueStorageAdapter,
  snapshots: JournalSnapshotEntry[],
) {
  for (let index = snapshots.length - 1; index >= 0; index -= 1) {
    const entry = snapshots[index];
    try {
      await applyStorageValue(storage, entry.key, entry.previousValue);
    } catch {
      // Attempt every key rollback before exiting.
    }
  }
}

/**
 * Writes queue and month-cache keys together behind a rollback journal.
 * If any write fails, all modified keys are restored to their pre-write state.
 */
export async function atomicQueueAndCacheWrite(
  storage: KeyValueStorageAdapter,
  options: {
    journalKey: string;
    now?: number;
    writes: AtomicWriteEntry[];
  },
): Promise<void> {
  if (options.writes.length === 0) return;

  const deduped = new Map<string, string | null>();
  for (const write of options.writes) {
    deduped.set(write.key, write.value);
  }

  const snapshots: JournalSnapshotEntry[] = [];
  for (const [key, nextValue] of deduped.entries()) {
    const previousValue = await storage.getItem(key);
    snapshots.push({ key, nextValue, previousValue });
  }

  const journal: AtomicWriteJournal = {
    entries: snapshots,
    startedAt: options.now ?? Date.now(),
  };
  await storage.setItem(options.journalKey, JSON.stringify(journal));

  try {
    for (const entry of snapshots) {
      await applyStorageValue(storage, entry.key, entry.nextValue);
    }
  } catch (error) {
    await rollbackSnapshots(storage, snapshots);
    await storage.removeItem(options.journalKey).catch(() => undefined);
    throw error;
  }

  await storage.removeItem(options.journalKey).catch(() => undefined);
}

/**
 * Recovers an interrupted atomic write journal on startup or before queue reads.
 * Returns true if a leftover journal was found and cleaned up.
 */
export async function recoverAtomicWriteJournal(
  storage: KeyValueStorageAdapter,
  journalKey: string,
): Promise<boolean> {
  const raw = await storage.getItem(journalKey);
  if (!raw) return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    await storage.removeItem(journalKey).catch(() => undefined);
    return true;
  }

  const record = objectValue(parsed);
  const entries = Array.isArray(record?.entries)
    ? (record.entries as JournalSnapshotEntry[])
    : [];

  if (entries.length === 0) {
    await storage.removeItem(journalKey).catch(() => undefined);
    return true;
  }

  let allApplied = true;
  for (const entry of entries) {
    const current = await storage.getItem(entry.key);
    if (current !== entry.nextValue) {
      allApplied = false;
      break;
    }
  }

  if (!allApplied) {
    await rollbackSnapshots(storage, entries);
  }
  await storage.removeItem(journalKey).catch(() => undefined);
  return true;
}

/** Summarizes the local pending change for conflict comparison UI. */
export function summarizePendingOpLocalChange(op: PendingOp): string {
  if (op.opType === "create") {
    const { amount, currency_code, note, transaction_date, type } =
      op.payload.data;
    const prefix = type === "Revenue" ? "Add income" : "Add outflow";
    const notePart = note ? ` · ${note}` : "";
    return `${prefix} ${amount} ${currency_code || ""} on ${transaction_date}${notePart}`.trim();
  }

  if (op.opType === "delete") {
    return `Delete entry (${op.payload.transactionDate || "unknown date"})`;
  }

  const parts: string[] = [];
  const data = op.payload.data;
  if (typeof data.amount === "number") {
    parts.push(`Amount ${data.amount}`);
  }
  if (typeof data.note === "string") {
    parts.push(data.note ? `Note "${data.note}"` : "Cleared note");
  }
  if (typeof data.category_id === "string") {
    parts.push(`Category ${data.category_id}`);
  }
  if (typeof data.transaction_date === "string") {
    parts.push(`Date ${data.transaction_date}`);
  }
  if (typeof data.type === "string") {
    parts.push(data.type === "Revenue" ? "Income" : "Outflow");
  }
  return parts.length > 0 ? parts.join(" · ") : "Edited transaction";
}

/** Re-queues a conflicted operation with a fresh idempotency key and revision. */
export function resolveConflictOpKeepLocal(
  op: PendingOp,
  options: {
    newIdempotencyKey: string;
    now: number;
    serverRevision?: number | null;
  },
): PendingOp {
  const baseReset = {
    conflictDetail: null,
    dispatchedAt: null,
    dispatchedPayloadHash: null,
    idempotencyKey: options.newIdempotencyKey,
    lastAttemptAt: null,
    lastError: null,
    nextRetryAt: 0,
    retryCount: 0,
    schemaVersion: 2 as const,
    status: "queued" as const,
    updatedAt: options.now,
  };

  if (op.opType === "create") {
    return {
      ...op,
      ...baseReset,
    };
  }

  const nextExpectedRevision =
    options.serverRevision !== undefined
      ? options.serverRevision
      : (op.conflictDetail?.serverTransaction?.revision ??
        op.payload.expectedRevision);

  if (op.opType === "update") {
    return {
      ...op,
      ...baseReset,
      payload: {
        ...op.payload,
        expectedRevision: nextExpectedRevision,
      },
    };
  }

  return {
    ...op,
    ...baseReset,
    payload: {
      ...op.payload,
      expectedRevision: nextExpectedRevision,
    },
  };
}

/** Removes a conflicted operation when the user chooses the server version. */
export function resolveConflictOpAcceptServer(
  operations: PendingOp[],
  opId: string,
): PendingOp[] {
  return operations.filter((operation) => operation.id !== opId);
}

/** Formats a `lastSyncedAt` epoch millisecond timestamp for status banners. */
export function formatLastSyncedAt(
  lastSyncedAt: number | null,
  now = Date.now(),
): string {
  if (lastSyncedAt == null || !Number.isFinite(lastSyncedAt)) {
    return "Not synced yet";
  }

  const diffMs = Math.max(0, now - lastSyncedAt);
  if (diffMs < 60_000) return "Just now";
  if (diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)}m ago`;
  }

  const syncedDate = new Date(lastSyncedAt);
  const currentDate = new Date(now);
  const sameDay =
    syncedDate.getFullYear() === currentDate.getFullYear() &&
    syncedDate.getMonth() === currentDate.getMonth() &&
    syncedDate.getDate() === currentDate.getDate();

  if (sameDay) {
    return syncedDate.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  }

  return syncedDate.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
  });
}
