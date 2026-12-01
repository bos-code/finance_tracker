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
import { useAuth } from "@/hooks/use-auth";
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
  const { isOnline } = useNetwork();
  const [isSyncing, setIsSyncing] = useState(false);
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [conflicts, setConflicts] = useState<PendingOp[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [isResolverOpen, setIsResolverOpen] = useState(false);
  const [justSynced, setJustSynced] = useState(false);
  const syncFlight = useRef<Promise<void> | null>(null);
  const syncedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshPendingCount = useCallback(async () => {
    if (!userId) {
      setSummary(EMPTY_SUMMARY);
      setConflicts([]);
      setLastSyncedAt(null);
      setIsResolverOpen(false);
      return;
    }
    try {
      const [operations, syncedTimestamp] = await Promise.all([
        getPendingOps(userId),
        workspaceId ? getLastSyncedAt(userId, workspaceId) : Promise.resolve(null),
      ]);
      setSummary(summarizeOperations(operations));
      setConflicts(
        operations.filter((operation) => operation.status === "conflict"),
      );
      setLastSyncedAt(syncedTimestamp);
    } catch (error) {
      console.warn("[offline] Could not read the local queue:", error);
    }
  }, [userId, workspaceId]);

  const runSync = useCallback(
    async (mode: "due" | "failed" | "force" = "due") => {
      if (!isOnline || !userId || !workspace || !activeAccount) return;
      if (syncFlight.current) return syncFlight.current;

      const flight = (async () => {
        setIsSyncing(true);
        try {
          await scopePendingOps(userId, {
            accountId: activeAccount.id,
            currencyCode: workspace.default_currency,
            workspaceId: workspace.id,
          });
          const result =
            mode === "failed"
              ? await retryFailedOps(userId, workspace.id)
              : await syncPendingOps(userId, mode === "force", workspace.id);
          await refreshPendingCount();
          if (result.synced > 0) {
            await queryClient.invalidateQueries({
              queryKey: transactionKeys.all,
            });
            setJustSynced(true);
            if (syncedTimer.current) clearTimeout(syncedTimer.current);
            syncedTimer.current = setTimeout(() => {
              setJustSynced(false);
            }, 2500);
          }
        } catch (error) {
          console.warn("[offline] Could not synchronize local changes:", error);
          await refreshPendingCount();
        } finally {
          setIsSyncing(false);
        }
      })();

      syncFlight.current = flight;
      try {
        await flight;
      } finally {
        if (syncFlight.current === flight) syncFlight.current = null;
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
    setIsResolverOpen(true);
  }, []);

  const closeConflictResolver = useCallback(() => {
    setIsResolverOpen(false);
  }, []);

  const resolveConflictAcceptServer = useCallback(
    async (opId: string) => {
      if (!userId) return;
      const { operations } = await resolveConflictAcceptServerInStore(
        userId,
        opId,
      );
      await refreshPendingCount();
      await queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      if (!operations.some((operation) => operation.status === "conflict")) {
        setIsResolverOpen(false);
      }
    },
    [queryClient, refreshPendingCount, userId],
  );

  const resolveConflictKeepLocal = useCallback(
    async (opId: string) => {
      if (!userId) return;
      const allOps = await getPendingOps(userId);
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
          if (latest) serverRevision = latest.revision;
        } catch {
          // Keep stored conflict server revision when network fetch fails.
        }
      }

      const { operations } = await resolveConflictKeepLocalInStore(
        userId,
        opId,
        {
          newIdempotencyKey: generateTransactionIdempotencyKey(target.opType),
          serverRevision,
        },
      );
      await refreshPendingCount();
      await queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      if (!operations.some((operation) => operation.status === "conflict")) {
        setIsResolverOpen(false);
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
    ],
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void refreshPendingCount();
    });
    return () => {
      active = false;
    };
  }, [refreshPendingCount]);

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
      isSyncing,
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
      isSyncing,
      justSynced,
      lastSyncedAt,
      openConflictResolver,
      refreshPendingCount,
      resolveConflictAcceptServer,
      resolveConflictKeepLocal,
      retryFailed,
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
