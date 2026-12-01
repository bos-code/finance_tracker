import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  assessPeriodCacheCompleteness,
  createTransaction,
  deleteTransaction,
  getPeriodCacheCompleteness,
  getTransactionsByMonth,
  listTransactionsInRange,
  restoreTransaction,
  updateTransaction,
  type PeriodCacheCompleteness,
  type Transaction,
  type TransactionInsert,
  type TransactionUpdate,
} from "@/services/supabase/transaction-service";
import type { StagedReceiptAttachment } from "@/services/offline/pending-op";
import { useAuth } from "@/hooks/use-auth";
import { useWorkspace } from "@/hooks/use-workspace";
import { useOffline } from "@/context/offline-context";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import {
  createPreviewTransaction,
  deletePreviewTransaction,
  getPreviewTransactions,
  restorePreviewTransaction,
  searchPreviewTransactionsInRange,
  updatePreviewTransaction,
} from "@/fixtures/preview-data";
import { multiplyByExchangeRate } from "@/utils/money";

export const transactionKeys = {
  all: ["transactions"] as const,
  cacheStatus: (
    userId: string,
    workspaceId: string,
    year: number,
    month: number | undefined,
    isOnline: boolean,
    dataUpdatedAt: number,
    isError: boolean,
  ) =>
    [
      ...transactionKeys.all,
      "cache-status",
      userId,
      workspaceId,
      year,
      month ?? "year",
      isOnline,
      dataUpdatedAt,
      isError,
    ] as const,
  month: (
    userId: string,
    workspaceId: string,
    year: number,
    month?: number,
  ) =>
    [...transactionKeys.all, userId, workspaceId, year, month].filter(
      Boolean,
    ) as string[],
  range: (
    userId: string,
    workspaceId: string,
    startDate: string,
    endDate: string,
  ) =>
    [
      ...transactionKeys.all,
      "range",
      userId,
      workspaceId,
      startDate,
      endDate,
    ] as const,
};

export type CreateTransactionMutationInput =
  | TransactionInsert
  | {
      data: TransactionInsert;
      pendingAttachment?: StagedReceiptAttachment;
    };

function normalizeCreateInput(input: CreateTransactionMutationInput): {
  data: TransactionInsert;
  pendingAttachment?: StagedReceiptAttachment;
} {
  if ("data" in input) {
    return input;
  }
  return { data: input };
}

export function useTransactions(year: number, month?: number) {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const { isOnline } = useOffline();
  const userId = user?.uid || "";
  const workspaceId = workspace?.id || "";

  const query = useQuery({
    queryKey: transactionKeys.month(userId, workspaceId, year, month),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve(getPreviewTransactions(year, month))
        : getTransactionsByMonth(userId, workspaceId, year, month, isOnline),
    enabled: UI_PREVIEW_ENABLED || (!!userId && !!workspaceId),
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  const effectiveOnline = isOnline && !query.isError;
  const cacheQuery = useQuery<PeriodCacheCompleteness>({
    queryKey: transactionKeys.cacheStatus(
      userId,
      workspaceId,
      year,
      month,
      isOnline,
      query.dataUpdatedAt,
      query.isError,
    ),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve(
            assessPeriodCacheCompleteness({
              cachedTransactions: query.data ?? [],
              isOnline: true,
            }),
          )
        : getPeriodCacheCompleteness(
            userId,
            workspaceId,
            year,
            month,
            effectiveOnline,
          ),
    enabled: UI_PREVIEW_ENABLED || (!!userId && !!workspaceId),
    staleTime: 0,
  });

  const isCacheComplete = cacheQuery.data?.isCacheComplete ?? true;

  return {
    ...query,
    cacheCompleteness: cacheQuery.data,
    isCacheComplete,
  };
}

export function useTransactionRangeSearch(params: {
  enabled: boolean;
  endDate: string;
  startDate: string;
}) {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const { isOnline } = useOffline();
  const userId = user?.uid || "";
  const workspaceId = workspace?.id || "";

  return useQuery({
    enabled:
      params.enabled &&
      !!params.startDate &&
      !!params.endDate &&
      (UI_PREVIEW_ENABLED || (!!userId && !!workspaceId)),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve(
            searchPreviewTransactionsInRange(params.startDate, params.endDate),
          )
        : listTransactionsInRange({
            endDate: params.endDate,
            isOnline,
            startDate: params.startDate,
            userId,
            workspaceId,
          }),
    queryKey: transactionKeys.range(
      userId,
      workspaceId,
      params.startDate,
      params.endDate,
    ),
    staleTime: 1000 * 60 * 2,
  });
}

export function useCreateTransaction() {
  const queryClient = useQueryClient();
  const { isOnline, refreshPendingCount } = useOffline();

  return useMutation({
    mutationFn: (input: CreateTransactionMutationInput) => {
      const { data, pendingAttachment } = normalizeCreateInput(input);
      return UI_PREVIEW_ENABLED
        ? createPreviewTransaction(data)
        : createTransaction(data, { isOnline, pendingAttachment });
    },
    onMutate: async (input) => {
      const { data: newTx } = normalizeCreateInput(input);
      const [year, month] = newTx.transaction_date.split("-").map(Number);
      const queryKey = transactionKeys.month(
        newTx.user_id,
        newTx.workspace_id,
        year,
        month,
      );

      await queryClient.cancelQueries({ queryKey });
      const previousTransactions =
        queryClient.getQueryData<Transaction[]>(queryKey);

      const timestamp = new Date().toISOString();
      const optimisticId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const optimisticTx: Transaction = {
        ...newTx,
        base_amount: multiplyByExchangeRate(newTx.amount, newTx.exchange_rate),
        created_at: timestamp,
        deleted_at: null,
        id: optimisticId,
        idempotency_key: null,
        lifecycle: "confirmed",
        revision: 1,
        source: "mobile_app",
        sync_state: isOnline ? "syncing" : "queued",
        updated_at: timestamp,
      };
      queryClient.setQueryData<Transaction[]>(queryKey, (old) => [
        optimisticTx,
        ...(old || []),
      ]);

      return { optimisticId, previousTransactions, queryKey };
    },
    onError: (_err, _input, context) => {
      if (context?.queryKey) {
        queryClient.setQueryData(context.queryKey, context.previousTransactions);
      }
    },
    onSuccess: (saved, _input, context) => {
      if (!context?.queryKey) return;
      queryClient.setQueryData<Transaction[]>(context.queryKey, (current) => [
        saved,
        ...(current ?? []).filter(
          (transaction) =>
            transaction.id !== context.optimisticId &&
            transaction.id !== saved.id,
        ),
      ]);
    },
    onSettled: () => {
      void refreshPendingCount();
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();
  const { isOnline, refreshPendingCount } = useOffline();

  return useMutation({
    mutationFn: ({
      current,
      patch,
    }: {
      current: Transaction;
      patch: TransactionUpdate;
    }) =>
      UI_PREVIEW_ENABLED
        ? updatePreviewTransaction(current.id, patch)
        : updateTransaction(current.id, patch, {
            current,
            expectedRevision: current.revision,
            isOnline,
            transactionDate: current.transaction_date,
            userId: current.user_id,
            workspaceId: current.workspace_id,
          }),
    onSettled: () => {
      void refreshPendingCount();
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();
  const { isOnline, refreshPendingCount } = useOffline();

  return useMutation({
    mutationFn: async (transaction: Transaction) => {
      if (UI_PREVIEW_ENABLED) {
        await deletePreviewTransaction(transaction.id);
        return transaction;
      }
      await deleteTransaction(transaction.id, {
        current: transaction,
        expectedRevision: transaction.revision,
        isOnline,
        transactionDate: transaction.transaction_date,
        userId: transaction.user_id,
        workspaceId: transaction.workspace_id,
      });
      return transaction;
    },
    onSettled: () => {
      void refreshPendingCount();
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}

export function useRestoreTransaction() {
  const queryClient = useQueryClient();
  const { isOnline, refreshPendingCount } = useOffline();

  return useMutation({
    mutationFn: ({
      idempotencyKey,
      transaction,
    }: {
      idempotencyKey?: string;
      transaction: Transaction;
    }) =>
      UI_PREVIEW_ENABLED
        ? restorePreviewTransaction(transaction)
        : restoreTransaction(transaction, { idempotencyKey, isOnline }),
    onSettled: () => {
      void refreshPendingCount();
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}
