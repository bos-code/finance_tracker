import type { TransactionRecord } from "@/contracts/backend";
import {
  assertFrozenPayloadUnchanged,
  freezeOperationForDispatch,
  isOperationDue,
  nextRetryTime,
  summarizePendingOpLocalChange,
} from "@/features/transactions/offline-queue";
import {
  cleanupStagedReceipt,
  readStagedReceiptFile,
} from "@/services/attachments/receipt-file-service";
import { toBackendError } from "@/services/backend/errors";
import { uploadTransactionAttachment } from "@/services/supabase/attachment-service";
import {
  createTransaction,
  deleteTransaction,
  fetchTransactionRecord,
  updateTransaction,
} from "@/services/supabase/transaction-service";

import {
  completeCreateSyncWithCache,
  completeMutationSyncWithCache,
  getPendingOps,
  setCachedTransactionSyncState,
  setLastSyncedAt,
  updatePendingOp,
} from "./offline-store";
import type { ConflictDetail, PendingOp } from "./pending-op";

export type SyncResult = {
  conflicts: number;
  failed: number;
  receiptFailed: number;
  remaining: number;
  synced: number;
};

const activeSyncs = new Map<string, Promise<SyncResult>>();

async function markCacheState(
  operation: PendingOp,
  state: "conflict" | "failed" | "syncing",
  errorCode?: ReturnType<typeof toBackendError>["code"],
) {
  const transactionId =
    operation.opType === "create"
      ? operation.payload.tempId
      : operation.payload.transactionId;
  const transactionDate =
    operation.opType === "create"
      ? operation.payload.data.transaction_date
      : operation.payload.transactionDate;
  const workspaceId =
    operation.opType === "create"
      ? operation.payload.data.workspace_id
      : operation.payload.workspaceId;
  if (!transactionDate || !workspaceId) return;
  await setCachedTransactionSyncState(
    operation.userId,
    workspaceId,
    transactionDate,
    transactionId,
    state,
    errorCode,
  );
}

async function executeFrozenOperation(
  frozen: PendingOp,
): Promise<{ receiptFailed: boolean }> {
  assertFrozenPayloadUnchanged(frozen, frozen);

  if (frozen.opType === "create") {
    const saved = await createTransaction(frozen.payload.data, {
      idempotencyKey: frozen.idempotencyKey,
      isOnline: true,
      queueOnNetworkFailure: false,
      source: frozen.payload.source,
    });

    await completeCreateSyncWithCache(
      frozen.userId,
      frozen.id,
      frozen.payload.tempId,
      frozen.payload.data.transaction_date,
      saved,
    );
    if (saved.workspace_id) {
      await setLastSyncedAt(frozen.userId, saved.workspace_id, Date.now());
    }

    let receiptFailed = false;
    if (frozen.payload.pendingAttachment && saved.workspace_id) {
      try {
        const preparedFile = await readStagedReceiptFile(
          frozen.payload.pendingAttachment,
        );
        await uploadTransactionAttachment({
          file: preparedFile,
          ownerUserId: frozen.userId,
          transaction: saved,
          workspaceId: saved.workspace_id,
        });
        cleanupStagedReceipt(frozen.payload.pendingAttachment.localUri);
      } catch (receiptError) {
        receiptFailed = true;
        console.warn(
          "[offline] Transaction synced, but staged receipt upload failed:",
          receiptError,
        );
      }
    }

    return { receiptFailed };
  }

  if (frozen.opType === "delete") {
    await deleteTransaction(frozen.payload.transactionId, {
      expectedRevision: frozen.payload.expectedRevision,
      idempotencyKey: frozen.idempotencyKey,
      isOnline: true,
      queueOnNetworkFailure: false,
      transactionDate: frozen.payload.transactionDate,
      userId: frozen.userId,
      workspaceId: frozen.payload.workspaceId,
    });
    await completeMutationSyncWithCache(
      frozen.userId,
      frozen.id,
      frozen.payload.workspaceId,
      frozen.payload.transactionDate,
      frozen.payload.transactionId,
      "delete",
    );
    if (frozen.payload.workspaceId) {
      await setLastSyncedAt(
        frozen.userId,
        frozen.payload.workspaceId,
        Date.now(),
      );
    }
    return { receiptFailed: false };
  }

  const saved = await updateTransaction(
    frozen.payload.transactionId,
    frozen.payload.data,
    {
      expectedRevision: frozen.payload.expectedRevision,
      idempotencyKey: frozen.idempotencyKey,
      isOnline: true,
      queueOnNetworkFailure: false,
      transactionDate: frozen.payload.transactionDate,
      userId: frozen.userId,
      workspaceId: frozen.payload.workspaceId,
    },
  );
  await completeMutationSyncWithCache(
    frozen.userId,
    frozen.id,
    saved.workspace_id || frozen.payload.workspaceId,
    frozen.payload.transactionDate,
    frozen.payload.transactionId,
    "update",
    saved,
  );
  const workspaceId = saved.workspace_id || frozen.payload.workspaceId;
  if (workspaceId) {
    await setLastSyncedAt(frozen.userId, workspaceId, Date.now());
  }
  return { receiptFailed: false };
}

async function fetchServerRowForConflict(
  operation: PendingOp,
): Promise<TransactionRecord | null> {
  if (operation.opType === "create") return null;
  const transactionId = operation.payload.transactionId;
  if (!transactionId || transactionId.startsWith("local_")) return null;
  try {
    return await fetchTransactionRecord(transactionId);
  } catch {
    return null;
  }
}

async function runSync(
  userId: string,
  force: boolean,
  workspaceId?: string,
): Promise<SyncResult> {
  const initial = await getPendingOps(userId);
  const candidateIds = initial
    .filter((operation) => isOperationDue(operation, Date.now(), force))
    .map((operation) => operation.id);
  let conflicts = 0;
  let failed = 0;
  let receiptFailed = 0;
  let synced = 0;

  for (const operationId of candidateIds) {
    const operation = (await getPendingOps(userId)).find(
      (candidate) => candidate.id === operationId,
    );
    if (!operation || !isOperationDue(operation, Date.now(), force)) continue;

    const attemptedAt = Date.now();
    const frozen = freezeOperationForDispatch(operation, attemptedAt);
    await updatePendingOp(userId, operation.id, (current) =>
      freezeOperationForDispatch(current, attemptedAt),
    );
    await markCacheState(frozen, "syncing");

    try {
      const outcome = await executeFrozenOperation(frozen);
      synced += 1;
      if (outcome.receiptFailed) {
        receiptFailed += 1;
      }
    } catch (error) {
      const backendError = toBackendError(error, "TRANSACTION_WRITE_FAILED");
      const retryCount = frozen.retryCount + 1;
      const status = backendError.code === "CONFLICT" ? "conflict" : "failed";
      const failedAt = Date.now();
      const nextRetryAt = backendError.retryable
        ? nextRetryTime(retryCount, failedAt)
        : Number.MAX_SAFE_INTEGER;

      const conflictDetail: ConflictDetail | null =
        status === "conflict"
          ? {
              detectedAt: failedAt,
              localSummary: summarizePendingOpLocalChange(frozen),
              serverTransaction: await fetchServerRowForConflict(frozen),
            }
          : null;

      await updatePendingOp(userId, frozen.id, (current) => ({
        ...current,
        conflictDetail: conflictDetail ?? current.conflictDetail ?? null,
        dispatchedAt: frozen.dispatchedAt,
        dispatchedPayloadHash: frozen.dispatchedPayloadHash,
        lastError: {
          at: failedAt,
          code: backendError.code,
          message: backendError.message,
        },
        nextRetryAt,
        retryCount,
        schemaVersion: 2,
        status,
        updatedAt: failedAt,
      }));
      await markCacheState(frozen, status, backendError.code);
      if (status === "conflict") conflicts += 1;
      else failed += 1;
    }
  }

  const remaining = (await getPendingOps(userId)).length;
  if (workspaceId && conflicts === 0 && failed === 0 && remaining === 0) {
    await setLastSyncedAt(userId, workspaceId, Date.now());
  }

  return {
    conflicts,
    failed,
    receiptFailed,
    remaining,
    synced,
  };
}

/** Drains due operations once. Calls for the same user share one sync flight. */
export function syncPendingOps(
  userId: string,
  force = false,
  workspaceId?: string,
) {
  const active = activeSyncs.get(userId);
  if (active) return active;

  const sync = runSync(userId, force, workspaceId).finally(() => {
    if (activeSyncs.get(userId) === sync) activeSyncs.delete(userId);
  });
  activeSyncs.set(userId, sync);
  return sync;
}

export async function retryFailedOps(userId: string, workspaceId?: string) {
  const operations = await getPendingOps(userId);
  for (const operation of operations) {
    if (operation.status !== "failed") continue;
    await updatePendingOp(userId, operation.id, (current) => ({
      ...current,
      lastError: null,
      nextRetryAt: 0,
      status: "queued",
      updatedAt: Date.now(),
    }));
  }
  return syncPendingOps(userId, true, workspaceId);
}
