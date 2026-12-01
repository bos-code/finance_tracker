import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ConflictResolverSheet } from "@/components/finance/conflict-resolver-sheet";
import { createSessionEpochTracker } from "@/features/auth/session-guard";
import { useAuth } from "@/hooks/use-auth";
import { attachmentKeys } from "@/hooks/use-attachments";
import { useNetwork } from "@/hooks/use-network";
import { transactionKeys } from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  getLastSyncedAt,
  getPendingOps,
  resolveConflictAcceptServerInStore,
  resolveConflictKeepLocalInStore,
  scopePendingOps,
} from "@/services/offline/offline-store";
import type { PendingOp } from "@/services/offline/pending-op";
import {
  retryFailedOps,
  syncPendingOps,
} from "@/services/offline/sync-service";
import {
  fetchTransactionRecord,
  generateTransactionIdempotencyKey,
} from "@/services/supabase/transaction-service";

type OfflineContextValue = {
  closeConflictResolver: () => void;
  conflictCount: number;
  conflicts: PendingOp[];
  failedCount: number;
  isOnline: boolean;
  isResolverOpen: boolean;
  isSyncing: boolean;
  justSynced: boolean;
  lastSyncedAt: number | null;
  openConflictResolver: () => void;
  pendingCount: number;
  queuedCount: number;
  refreshPendingCount: () => Promise<void>;
  resolveConflictAcceptServer: (opId: string) => Promise<void>;
  resolveConflictKeepLocal: (opId: string) => Promise<void>;
  retryFailed: () => Promise<void>;
  syncNow: () => Promise<void>;
};

const EMPTY_CONFLICTS: PendingOp[] = [];
const EMPTY_SUMMARY = {
  conflict: 0,
  failed: 0,
  queued: 0,
  syncing: 0,
  total: 0,
};

function summarizeOperations(operations: PendingOp[]) {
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

export const OfflineContext = createContext<OfflineContextValue | undefined>(
  undefined,
);

export function OfflineProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userId = user?.uid ?? null;
  const { activeAccount, workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? null;
  const scopeKey = userId ? `${userId}:${workspaceId ?? ""}` : null;
  const { isOnline } = useNetwork();
  const [isSyncing, setIsSyncing] = useState(false);
  const [queueState, setQueueState] = useState<{
    conflicts: PendingOp[];
    lastSyncedAt: number | null;
    ownerUserId: string | null;
    summary: typeof EMPTY_SUMMARY;
    workspaceId: string | null;
  }>({
    conflicts: EMPTY_CONFLICTS,
    lastSyncedAt: null,
    ownerUserId: null,
    summary: EMPTY_SUMMARY,
    workspaceId: null,
  });
  const [resolverOwnerUserId, setResolverOwnerUserId] = useState<string | null>(
    null,
  );
  const [justSyncedScope, setJustSyncedScope] = useState<string | null>(null);
  const [syncingScope, setSyncingScope] = useState<string | null>(null);
  const epochTrackerRef = useRef(createSessionEpochTracker(scopeKey));
  const refreshSeqRef = useRef(0);
  const syncFlight = useRef<{ epoch: number; flight: Promise<void> } | null>(
    null,
  );
  const syncedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isResolverOpen = Boolean(userId && resolverOwnerUserId === userId);
  const justSynced = Boolean(scopeKey && justSyncedScope === scopeKey);
  const scopedIsSyncing = Boolean(
    isSyncing && scopeKey && syncingScope === scopeKey,
  );

  const summary =
    userId && queueState.ownerUserId === userId
      ? queueState.summary
      : EMPTY_SUMMARY;
  const conflicts =
    userId && queueState.ownerUserId === userId
      ? queueState.conflicts
      : EMPTY_CONFLICTS;
  const lastSyncedAt =
    userId &&
    workspaceId &&
    queueState.ownerUserId === userId &&
    queueState.workspaceId === workspaceId
      ? queueState.lastSyncedAt
      : null;

  const refreshPendingCount = useCallback(async () => {
    const targetUserId = userId;
    const targetWorkspaceId = workspaceId;
    const targetScope = targetUserId
      ? `${targetUserId}:${targetWorkspaceId ?? ""}`
      : null;
    const epoch = epochTrackerRef.current.current();
    const seq = (refreshSeqRef.current += 1);

    if (!targetUserId) {
      setQueueState({
        conflicts: EMPTY_CONFLICTS,
        lastSyncedAt: null,
        ownerUserId: null,
        summary: EMPTY_SUMMARY,
        workspaceId: null,
      });
      setResolverOwnerUserId(null);
      return;
    }
    try {
      const [operations, syncedTimestamp] = await Promise.all([
        getPendingOps(targetUserId),
        targetWorkspaceId
          ? getLastSyncedAt(targetUserId, targetWorkspaceId)
          : Promise.resolve(null),
      ]);
      if (
        !epochTrackerRef.current.isActive(epoch, targetScope) ||
        refreshSeqRef.current !== seq
      ) {
        return;
      }
      setQueueState({
        conflicts: operations.filter(
          (operation) => operation.status === "conflict",
        ),
        lastSyncedAt: syncedTimestamp,
        ownerUserId: targetUserId,
        summary: summarizeOperations(operations),
        workspaceId: targetWorkspaceId,
      });
    } catch (error) {
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      console.warn("[offline] Could not read the local queue:", error);
    }
  }, [userId, workspaceId]);

  const runSync = useCallback(
    async (mode: "due" | "failed" | "force" = "due") => {
      if (!isOnline || !userId || !workspace || !activeAccount) return;
      const targetUserId = userId;
      const targetWorkspace = workspace;
      const targetAccount = activeAccount;
      const targetScope = `${targetUserId}:${targetWorkspace.id}`;
      const epoch = epochTrackerRef.current.current();
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      if (syncFlight.current && syncFlight.current.epoch === epoch) {
        return syncFlight.current.flight;
      }

      const flight = (async () => {
        setIsSyncing(true);
        setSyncingScope(targetScope);
        try {
          await scopePendingOps(targetUserId, {
            accountId: targetAccount.id,
            currencyCode: targetWorkspace.default_currency,
            workspaceId: targetWorkspace.id,
          });
          if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
          const result =
            mode === "failed"
              ? await retryFailedOps(targetUserId, targetWorkspace.id)
              : await syncPendingOps(
                  targetUserId,
                  mode === "force",
                  targetWorkspace.id,
                );
          if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
          await refreshPendingCount();
          if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
          if (result.synced > 0) {
            await Promise.all([
              queryClient.invalidateQueries({
                queryKey: transactionKeys.all,
              }),
              queryClient.invalidateQueries({
                queryKey: attachmentKeys.all,
              }),
            ]);
            if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
            setJustSyncedScope(targetScope);
            if (syncedTimer.current) clearTimeout(syncedTimer.current);
            syncedTimer.current = setTimeout(() => {
              if (epochTrackerRef.current.isActive(epoch, targetScope)) {
                setJustSyncedScope(null);
              }
            }, 2500);
          }
        } catch (error) {
          if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
          console.warn("[offline] Could not synchronize local changes:", error);
          await refreshPendingCount();
        } finally {
          if (epochTrackerRef.current.isActive(epoch, targetScope)) {
            setIsSyncing(false);
            setSyncingScope(null);
          }
        }
      })();

      syncFlight.current = { epoch, flight };
      try {
        await flight;
      } finally {
        if (syncFlight.current?.flight === flight) syncFlight.current = null;
      }
    },
    [
      activeAccount,
      isOnline,
      queryClient,
      refreshPendingCount,
      userId,
      workspace,
    ],
  );

  const retryFailed = useCallback(() => runSync("failed"), [runSync]);
  const syncNow = useCallback(() => runSync("force"), [runSync]);

  const openConflictResolver = useCallback(() => {
    if (!userId) return;
    setResolverOwnerUserId(userId);
  }, [userId]);

  const closeConflictResolver = useCallback(() => {
    setResolverOwnerUserId(null);
  }, []);

  const resolveConflictAcceptServer = useCallback(
    async (opId: string) => {
      if (!userId) return;
      const targetUserId = userId;
      const targetScope = `${targetUserId}:${workspaceId ?? ""}`;
      const epoch = epochTrackerRef.current.current();
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;

      const { operations } = await resolveConflictAcceptServerInStore(
        targetUserId,
        opId,
      );
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      await refreshPendingCount();
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      await queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      if (!operations.some((operation) => operation.status === "conflict")) {
        setResolverOwnerUserId(null);
      }
    },
    [queryClient, refreshPendingCount, userId, workspaceId],
  );

  const resolveConflictKeepLocal = useCallback(
    async (opId: string) => {
      if (!userId) return;
      const targetUserId = userId;
      const targetScope = `${targetUserId}:${workspaceId ?? ""}`;
      const epoch = epochTrackerRef.current.current();
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;

      const allOps = await getPendingOps(targetUserId);
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      const target = allOps.find((operation) => operation.id === opId);
      if (!target) return;

      let serverRevision: number | null | undefined =
        target.conflictDetail?.serverTransaction?.revision;
      if (
        isOnline &&
        target.opType !== "create" &&
        target.payload.transactionId &&
        !target.payload.transactionId.startsWith("local_")
      ) {
        try {
          const latest = await fetchTransactionRecord(
            target.payload.transactionId,
          );
          if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
          if (latest) serverRevision = latest.revision;
        } catch {
          // Keep stored conflict server revision when network fetch fails.
        }
      }

      const { operations } = await resolveConflictKeepLocalInStore(
        targetUserId,
        opId,
        {
          newIdempotencyKey: generateTransactionIdempotencyKey(target.opType),
          serverRevision,
        },
      );
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      await refreshPendingCount();
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      await queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      if (!epochTrackerRef.current.isActive(epoch, targetScope)) return;
      if (!operations.some((operation) => operation.status === "conflict")) {
        setResolverOwnerUserId(null);
      }
      if (isOnline && workspace && activeAccount) {
        void runSync("force");
      }
    },
    [
      activeAccount,
      isOnline,
      queryClient,
      refreshPendingCount,
      runSync,
      userId,
      workspace,
      workspaceId,
    ],
  );

  useEffect(() => {
    let active = true;
    const tracker = epochTrackerRef.current;
    tracker.advance(scopeKey);
    syncFlight.current = null;
    if (syncedTimer.current) {
      clearTimeout(syncedTimer.current);
      syncedTimer.current = null;
    }

    void Promise.resolve().then(() => {
      if (!active) return;
      setIsSyncing(false);
      setSyncingScope(null);
      setJustSyncedScope(null);
      setResolverOwnerUserId(null);
      void refreshPendingCount();
    });
    return () => {
      active = false;
      tracker.advance(null);
    };
  }, [refreshPendingCount, scopeKey]);

  // Restores work after an app restart and drains it after every reconnection.
  useEffect(() => {
    if (isOnline && userId && workspace && activeAccount) {
      void runSync("due");
    }
  }, [activeAccount, isOnline, runSync, userId, workspace]);

  // Due retries use persisted exponential backoff; this timer merely wakes the
  // queue and does not reset any retry metadata.
  useEffect(() => {
    if (!isOnline || !user?.uid || !workspace || !activeAccount) return;
    const timer = setInterval(() => void runSync("due"), 30_000);
    return () => clearInterval(timer);
  }, [activeAccount, isOnline, runSync, user?.uid, workspace]);

  useEffect(
    () => () => {
      if (syncedTimer.current) clearTimeout(syncedTimer.current);
    },
    [],
  );

  const value = useMemo<OfflineContextValue>(
    () => ({
      closeConflictResolver,
      conflictCount: summary.conflict,
      conflicts,
      failedCount: summary.failed,
      isOnline,
      isResolverOpen,
      isSyncing: scopedIsSyncing,
      justSynced,
      lastSyncedAt,
      openConflictResolver,
      pendingCount: summary.total,
      queuedCount: summary.queued + summary.syncing,
      refreshPendingCount,
      resolveConflictAcceptServer,
      resolveConflictKeepLocal,
      retryFailed,
      syncNow,
    }),
    [
      closeConflictResolver,
      conflicts,
      isOnline,
      isResolverOpen,
      justSynced,
      lastSyncedAt,
      openConflictResolver,
      refreshPendingCount,
      resolveConflictAcceptServer,
      resolveConflictKeepLocal,
      retryFailed,
      scopedIsSyncing,
      summary,
      syncNow,
    ],
  );

  return (
    <OfflineContext.Provider value={value}>
      {children}
      <ConflictResolverSheet
        conflicts={conflicts}
        onAcceptServer={resolveConflictAcceptServer}
        onClose={closeConflictResolver}
        onKeepLocal={resolveConflictKeepLocal}
        visible={isResolverOpen}
      />
    </OfflineContext.Provider>
  );
}

export function useOffline() {
  const context = useContext(OfflineContext);
  if (!context) throw new Error("useOffline must be used inside OfflineProvider");
  return context;
}
