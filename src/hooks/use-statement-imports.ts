import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import type {
  BankStatementTemplateContract,
  CategoryRuleContract,
  CategoryRuleMatchType,
  ReconciliationLinkContract,
  StatementColumnMapping,
  StatementFileFormat,
  StatementImportContract,
  StatementImportRowContract,
  StatementRowMatchStatus,
  StatementRowReviewDecision,
  TransactionRecord,
  TransactionType,
} from "@/contracts/backend";
import {
  acceptValidatedNewRows,
  buildLearnedCategoryMappings,
  categorizeStatementRow,
  parseAndReconcileStatement,
  type CommitStatementImportResult,
  type ExistingLedgerTransaction,
  type StatementImportPipelineResult,
  type UndoStatementImportResult,
} from "@/features/imports";
import {
  PREVIEW_ACCOUNT_ID,
  PREVIEW_USER,
  PREVIEW_WORKSPACE_ID,
  searchPreviewTransactionsInRange,
} from "@/fixtures/preview-data";
import { useAuth } from "@/hooks/use-auth";
import { transactionKeys } from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  commitStatementImport,
  createCategoryRule,
  deleteBankStatementTemplate,
  deleteCategoryRule,
  listBankStatementTemplates,
  listCategoryRules,
  listExistingTransactionsForImport,
  listReconciliationLinks,
  listStatementImportRows,
  listStatementImportRowsForAccount,
  listStatementImports,
  purgeStatementSourceFile,
  reapplyCategoryRulesToImport,
  saveBankStatementTemplate,
  stageStatementImport,
  undoStatementImport,
  updateStatementImportRow,
  updateStatementImportRowsBatch,
} from "@/services/supabase/import-service";

export const statementImportKeys = {
  all: ["statement-imports"] as const,
  accountRows: (workspaceId: string, accountId: string) =>
    [...statementImportKeys.all, "account-rows", workspaceId, accountId] as const,
  existingTxs: (workspaceId: string, accountId?: string) =>
    [
      ...statementImportKeys.all,
      "existing-txs",
      workspaceId,
      accountId ?? "all",
    ] as const,
  links: (workspaceId: string, importId?: string) =>
    [
      ...statementImportKeys.all,
      "links",
      workspaceId,
      importId ?? "all",
    ] as const,
  list: (workspaceId: string, accountId?: string) =>
    [
      ...statementImportKeys.all,
      "list",
      workspaceId,
      accountId ?? "all",
    ] as const,
  rows: (importId: string) =>
    [...statementImportKeys.all, "rows", importId] as const,
  rules: (workspaceId: string) =>
    [...statementImportKeys.all, "rules", workspaceId] as const,
  templates: (workspaceId: string) =>
    [...statementImportKeys.all, "templates", workspaceId] as const,
};

let previewImports: StatementImportContract[] = [];
let previewRows: StatementImportRowContract[] = [];
let previewLinks: ReconciliationLinkContract[] = [];
let previewRules: CategoryRuleContract[] = [
  {
    category_id: "eat",
    created_at: new Date().toISOString(),
    id: "preview-rule-1",
    is_active: true,
    match_type: "contains",
    pattern: "chicken republic",
    priority: 10,
    transaction_type: "Expenditure",
    updated_at: new Date().toISOString(),
    user_id: PREVIEW_USER.uid,
    workspace_id: PREVIEW_WORKSPACE_ID,
  },
];
let previewTemplates: BankStatementTemplateContract[] = [];

export function useStatementImports(accountId?: string) {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: UI_PREVIEW_ENABLED || Boolean(workspaceId),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve(
            accountId
              ? previewImports.filter((imp) => imp.account_id === accountId)
              : [...previewImports],
          )
        : listStatementImports(workspaceId, accountId),
    queryKey: statementImportKeys.list(workspaceId, accountId),
    staleTime: 1000 * 60,
  });
}

export function useStatementImportRows(importId: string | null) {
  return useQuery({
    enabled: Boolean(importId),
    queryFn: () => {
      if (!importId) return Promise.resolve([]);
      if (UI_PREVIEW_ENABLED) {
        return Promise.resolve(
          previewRows
            .filter((row) => row.import_id === importId)
            .sort((a, b) => a.row_index - b.row_index),
        );
      }
      return listStatementImportRows(importId);
    },
    queryKey: statementImportKeys.rows(importId ?? "none"),
    staleTime: 1000 * 30,
  });
}

export function useStatementImportRowsForAccount(accountId: string | null) {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: (UI_PREVIEW_ENABLED || Boolean(workspaceId)) && Boolean(accountId),
    queryFn: () => {
      if (!accountId) return Promise.resolve([]);
      if (UI_PREVIEW_ENABLED) {
        return Promise.resolve(
          previewRows.filter((row) => row.account_id === accountId),
        );
      }
      return listStatementImportRowsForAccount(workspaceId, accountId);
    },
    queryKey: statementImportKeys.accountRows(
      workspaceId,
      accountId ?? "none",
    ),
    staleTime: 1000 * 30,
  });
}

export function useReconciliationLinks(importId?: string) {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: UI_PREVIEW_ENABLED || Boolean(workspaceId),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve(
            importId
              ? previewLinks.filter((l) => l.import_id === importId)
              : [...previewLinks],
          )
        : listReconciliationLinks(workspaceId, importId),
    queryKey: statementImportKeys.links(workspaceId, importId),
    staleTime: 1000 * 30,
  });
}

export function useCategoryRules() {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: UI_PREVIEW_ENABLED || Boolean(workspaceId),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve([...previewRules])
        : listCategoryRules(workspaceId),
    queryKey: statementImportKeys.rules(workspaceId),
    staleTime: 1000 * 60 * 5,
  });
}

export function useBankStatementTemplates() {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: UI_PREVIEW_ENABLED || Boolean(workspaceId),
    queryFn: () =>
      UI_PREVIEW_ENABLED
        ? Promise.resolve([...previewTemplates])
        : listBankStatementTemplates(workspaceId),
    queryKey: statementImportKeys.templates(workspaceId),
    staleTime: 1000 * 60 * 5,
  });
}

export function useExistingTransactionsForImport(accountId?: string) {
  const { workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? "";

  return useQuery({
    enabled: UI_PREVIEW_ENABLED || Boolean(workspaceId),
    queryFn: async (): Promise<
      (TransactionRecord & { fingerprint?: string | null })[]
    > => {
      if (UI_PREVIEW_ENABLED) {
        const list = searchPreviewTransactionsInRange("2000-01-01", "2099-12-31");
        return (
          accountId ? list.filter((tx) => tx.account_id === accountId) : list
        ).map((tx) => ({ ...tx, fingerprint: null }));
      }
      return listExistingTransactionsForImport(workspaceId, accountId);
    },
    queryKey: statementImportKeys.existingTxs(workspaceId, accountId),
    staleTime: 1000 * 30,
  });
}

export function useStageStatementImport() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (input: {
      accountId: string;
      bytes: Uint8Array;
      currencyCode: string;
      dateOrder?: "DMY" | "MDY";
      existingTransactions: readonly (ExistingLedgerTransaction & {
        category_id: string;
      })[];
      fileName: string;
      mimeType?: string | null;
      openingBalanceMinor?: number;
      retainSourceFile?: boolean;
      template?: BankStatementTemplateContract | null;
    }): Promise<{
      pipeline: StatementImportPipelineResult;
      rows: StatementImportRowContract[];
      statementImport: StatementImportContract | null;
    }> => {
      if (UI_PREVIEW_ENABLED) {
        const pipeline = await parseAndReconcileStatement({
          accountId: input.accountId || PREVIEW_ACCOUNT_ID,
          bytes: input.bytes,
          currencyCode: input.currencyCode,
          dateOrder: input.dateOrder,
          existingTransactions: input.existingTransactions,
          fileName: input.fileName,
          forStaging: true,
          learnedMappings: buildLearnedCategoryMappings(input.existingTransactions),
          mimeType: input.mimeType,
          openingBalanceMinor: input.openingBalanceMinor,
          template: input.template
            ? {
                columnMapping: input.template.column_mapping,
                dateFormat: input.template.date_format,
                delimiter: input.template.delimiter,
                headerRowIndex: input.template.header_row_index,
                sheetName: input.template.sheet_name,
              }
            : undefined,
          userRules: previewRules,
        });
        if (!pipeline.ok) {
          return { pipeline, rows: [], statementImport: null };
        }
        const now = new Date().toISOString();
        const importId = `preview-imp-${Date.now()}`;
        const statementImport: StatementImportContract = {
          account_id: input.accountId || PREVIEW_ACCOUNT_ID,
          balance_check_details: {
            checkedTransitions: pipeline.balanceCheck.checkedTransitions,
            mismatches: pipeline.balanceCheck.mismatches,
            reason: pipeline.balanceCheck.reason,
          },
          balance_check_status: pipeline.balanceCheck.status,
          committed_at: null,
          conflict_count: pipeline.counts.conflictCount,
          created_at: now,
          currency_code: input.currencyCode,
          failure_reason: null,
          file_hash: pipeline.fileHash,
          file_name: pipeline.fileName,
          file_size_bytes: pipeline.size,
          id: importId,
          matched_count: pipeline.counts.matchedCount,
          mime_type: pipeline.mimeType,
          new_count: pipeline.counts.newCount,
          probable_count: pipeline.counts.probableCount,
          source_retained: Boolean(input.retainSourceFile),
          statement_order: pipeline.statementOrder,
          status: pipeline.status,
          storage_bucket: "statement-imports",
          storage_path: null,
          template_id: input.template?.id ?? null,
          total_rows: pipeline.counts.totalRows,
          undone_at: null,
          updated_at: now,
          user_id: PREVIEW_USER.uid,
          workspace_id: PREVIEW_WORKSPACE_ID,
        };
        const rows: StatementImportRowContract[] = pipeline.rows.map((r) => ({
          account_id: statementImport.account_id,
          amount: r.amount,
          amount_minor: r.amountMinor,
          balance: r.balance,
          balance_minor: r.balanceMinor,
          balance_verified: r.balanceVerified,
          category_id: r.categoryId,
          category_source: r.categorySource,
          committed_transaction_id: null,
          created_at: now,
          currency_code: r.currencyCode,
          fingerprint: r.fingerprint,
          id: `${importId}-row-${r.rowIndex}`,
          import_id: importId,
          match_confidence: r.matchConfidence,
          match_status: r.matchStatus,
          matched_transaction_id: r.matchedTransactionId,
          narration: r.narration,
          normalized_merchant: r.normalizedMerchant,
          occurrence_index: r.occurrenceIndex,
          raw_description: r.rawDescription,
          review_decision: r.matchStatus === "new" ? "approved" : "pending",
          row_index: r.rowIndex,
          transaction_date: r.transactionDate,
          type: r.type,
          updated_at: now,
          user_id: PREVIEW_USER.uid,
          validation_flags: r.validationFlags,
          value_date: r.valueDate,
          workspace_id: PREVIEW_WORKSPACE_ID,
        }));
        previewImports = [statementImport, ...previewImports];
        previewRows = [...rows, ...previewRows];
        return { pipeline, rows, statementImport };
      }

      if (!user?.uid || !workspace?.id) {
        throw new Error("Signed-in workspace required before importing statements.");
      }

      const staged = await stageStatementImport({
        ...input,
        userId: user.uid,
        workspaceId: workspace.id,
      });

      // Purge ephemeral source bytes post-parse by default (#57)
      if (!input.retainSourceFile && staged.statementImport?.storage_path) {
        await purgeStatementSourceFile(staged.statementImport).catch(
          () => undefined,
        );
      }

      return staged;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useUpdateStatementImportRow() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      rowId: string;
      updates: Partial<{
        amount: number;
        amount_minor: number;
        category_id: string;
        category_source: StatementImportRowContract["category_source"];
        match_confidence: number;
        match_status: StatementRowMatchStatus;
        matched_transaction_id: string | null;
        narration: string;
        review_decision: StatementRowReviewDecision;
        transaction_date: string;
        type: TransactionType;
        validation_flags: string[];
      }>;
    }) => {
      if (UI_PREVIEW_ENABLED) {
        previewRows = previewRows.map((row) =>
          row.id === input.rowId
            ? { ...row, ...input.updates, updated_at: new Date().toISOString() }
            : row,
        );
        const updated = previewRows.find((r) => r.id === input.rowId);
        if (!updated) throw new Error("Preview import row not found.");
        return updated;
      }
      return updateStatementImportRow(input.rowId, input.updates);
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({
        queryKey: statementImportKeys.rows(updated.import_id),
      });
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useApproveValidatedNewRows() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      importRecord: StatementImportContract;
      rows: readonly StatementImportRowContract[];
    }) => {
      const nextRows = acceptValidatedNewRows(input.rows, {
        balanceCheckStatus: input.importRecord.balance_check_status,
      });
      const changed = nextRows.filter(
        (row, idx) => row.review_decision !== input.rows[idx]?.review_decision,
      );
      if (changed.length === 0) return input.rows;

      if (UI_PREVIEW_ENABLED) {
        const byId = new Map(changed.map((r) => [r.id, r]));
        previewRows = previewRows.map((row) => byId.get(row.id) ?? row);
        return nextRows;
      }

      return updateStatementImportRowsBatch(
        changed.map((row) => ({
          patch: { review_decision: row.review_decision },
          rowId: row.id,
        })),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useCreateCategoryRule() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (input: {
      categoryId: string;
      matchType?: CategoryRuleMatchType;
      pattern: string;
      priority?: number;
      transactionType?: TransactionType | null;
    }) => {
      if (UI_PREVIEW_ENABLED) {
        const now = new Date().toISOString();
        const rule: CategoryRuleContract = {
          category_id: input.categoryId,
          created_at: now,
          id: `preview-rule-${Date.now()}`,
          is_active: true,
          match_type: input.matchType ?? "contains",
          pattern: input.pattern.trim(),
          priority: input.priority ?? 100,
          transaction_type: input.transactionType ?? null,
          updated_at: now,
          user_id: PREVIEW_USER.uid,
          workspace_id: PREVIEW_WORKSPACE_ID,
        };
        previewRules = [rule, ...previewRules];
        return rule;
      }
      if (!user?.uid || !workspace?.id) {
        throw new Error("Signed-in workspace required.");
      }
      return createCategoryRule({
        ...input,
        userId: user.uid,
        workspaceId: workspace.id,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useDeleteCategoryRule() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ruleId: string) => {
      if (UI_PREVIEW_ENABLED) {
        previewRules = previewRules.filter((r) => r.id !== ruleId);
        return;
      }
      await deleteCategoryRule(ruleId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useReapplyCategoryRules() {
  const queryClient = useQueryClient();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (input: {
      existingTransactions: readonly (ExistingLedgerTransaction & {
        category_id: string;
      })[];
      rows: readonly StatementImportRowContract[];
    }) => {
      if (UI_PREVIEW_ENABLED) {
        const learned = buildLearnedCategoryMappings(input.existingTransactions);
        const byId = new Map<string, StatementImportRowContract>();
        for (const row of input.rows) {
          if (row.committed_transaction_id) continue;
          const cat = categorizeStatementRow({
            learnedMappings: learned,
            narration: row.narration,
            normalizedMerchant: row.normalized_merchant,
            type: row.type,
            userRules: previewRules,
          });
          byId.set(row.id, {
            ...row,
            category_id: cat.categoryId,
            category_source: cat.source,
          });
        }
        previewRows = previewRows.map((row) => byId.get(row.id) ?? row);
        return [...byId.values()];
      }
      if (!workspace?.id) throw new Error("Workspace required.");
      return reapplyCategoryRulesToImport({
        existingTransactions: input.existingTransactions,
        rows: input.rows,
        workspaceId: workspace.id,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useSaveBankStatementTemplate() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (input: {
      accountId?: string | null;
      bankName: string;
      columnMapping: StatementColumnMapping;
      dateFormat?: "DMY" | "MDY" | "YMD" | null;
      delimiter?: string | null;
      fileFormat: StatementFileFormat;
      headerRowIndex?: number | null;
      sheetName?: string | null;
      templateName: string;
    }) => {
      if (UI_PREVIEW_ENABLED) {
        const now = new Date().toISOString();
        const tpl: BankStatementTemplateContract = {
          account_id: input.accountId ?? null,
          bank_name: input.bankName.trim(),
          column_mapping: input.columnMapping,
          created_at: now,
          date_format: input.dateFormat ?? null,
          delimiter: input.delimiter ?? null,
          file_format: input.fileFormat,
          header_row_index: input.headerRowIndex ?? null,
          id: `preview-tpl-${Date.now()}`,
          sheet_name: input.sheetName ?? null,
          template_name: input.templateName.trim(),
          updated_at: now,
          user_id: PREVIEW_USER.uid,
          workspace_id: PREVIEW_WORKSPACE_ID,
        };
        previewTemplates = [tpl, ...previewTemplates];
        return tpl;
      }
      if (!user?.uid || !workspace?.id) {
        throw new Error("Signed-in workspace required.");
      }
      return saveBankStatementTemplate({
        ...input,
        userId: user.uid,
        workspaceId: workspace.id,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useDeleteBankStatementTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (templateId: string) => {
      if (UI_PREVIEW_ENABLED) {
        previewTemplates = previewTemplates.filter((t) => t.id !== templateId);
        return;
      }
      await deleteBankStatementTemplate(templateId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}

export function useCommitStatementImport() {
  const queryClient = useQueryClient();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (input: {
      exchangeRate?: number;
      idempotencyKey?: string;
      importRecord: StatementImportContract;
      rows: readonly StatementImportRowContract[];
    }): Promise<CommitStatementImportResult> => {
      if (UI_PREVIEW_ENABLED) {
        const now = new Date().toISOString();
        let createdCount = 0;
        let linkedCount = 0;
        let skippedCount = 0;
        const createdTransactionIds: string[] = [];

        for (const row of input.rows) {
          if (row.review_decision === "skipped") {
            skippedCount += 1;
            continue;
          }
          if (row.match_status === "new" && row.review_decision === "approved") {
            const txId = `preview-stmt-tx-${row.row_index}-${Date.now()}`;
            createdTransactionIds.push(txId);
            createdCount += 1;
            previewRows = previewRows.map((r) =>
              r.id === row.id ? { ...r, committed_transaction_id: txId } : r,
            );
            previewLinks = [
              {
                account_id: row.account_id,
                created_at: now,
                fingerprint: row.fingerprint,
                id: `preview-link-${row.id}`,
                import_id: input.importRecord.id,
                import_row_id: row.id,
                link_status: "imported",
                transaction_id: txId,
                updated_at: now,
                user_id: PREVIEW_USER.uid,
                workspace_id: PREVIEW_WORKSPACE_ID,
              },
              ...previewLinks,
            ];
          } else if (row.matched_transaction_id) {
            linkedCount += 1;
            previewLinks = [
              {
                account_id: row.account_id,
                created_at: now,
                fingerprint: row.fingerprint,
                id: `preview-link-${row.id}`,
                import_id: input.importRecord.id,
                import_row_id: row.id,
                link_status: "matched",
                transaction_id: row.matched_transaction_id,
                updated_at: now,
                user_id: PREVIEW_USER.uid,
                workspace_id: PREVIEW_WORKSPACE_ID,
              },
              ...previewLinks,
            ];
          }
        }

        const updatedImport: StatementImportContract = {
          ...input.importRecord,
          committed_at: now,
          status: "committed",
          updated_at: now,
        };
        previewImports = previewImports.map((imp) =>
          imp.id === updatedImport.id ? updatedImport : imp,
        );
        return {
          createdCount,
          createdTransactionIds,
          importRecord: updatedImport,
          linkedCount,
          replayed: false,
          skippedCount,
        };
      }

      if (!workspace?.id) {
        throw new Error("Workspace required to commit statement import.");
      }
      return commitStatementImport({
        exchangeRate: input.exchangeRate,
        idempotencyKey: input.idempotencyKey,
        importRecord: input.importRecord,
        rows: input.rows,
        workspaceId: workspace.id,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}

export function useUndoStatementImport() {
  const queryClient = useQueryClient();
  const { workspace } = useWorkspace();

  return useMutation({
    mutationFn: async (
      importRecord: StatementImportContract,
    ): Promise<UndoStatementImportResult> => {
      if (UI_PREVIEW_ENABLED) {
        const now = new Date().toISOString();
        const deletedCount = previewRows.filter(
          (r) =>
            r.import_id === importRecord.id && r.committed_transaction_id != null,
        ).length;
        const preservedLinkedCount = previewLinks.filter(
          (l) => l.import_id === importRecord.id && l.link_status === "matched",
        ).length;
        previewLinks = previewLinks.filter(
          (l) => l.import_id !== importRecord.id,
        );
        const updatedImport: StatementImportContract = {
          ...importRecord,
          status: "undone",
          undone_at: now,
          updated_at: now,
        };
        previewImports = previewImports.map((imp) =>
          imp.id === updatedImport.id ? updatedImport : imp,
        );
        return {
          deletedCount,
          importRecord: updatedImport,
          preservedLinkedCount,
        };
      }

      if (!workspace?.id) {
        throw new Error("Workspace required to undo statement import.");
      }
      return undoStatementImport({
        importId: importRecord.id,
        workspaceId: workspace.id,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    },
  });
}

export function usePurgeStatementSourceFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      importRecord: Pick<StatementImportContract, "id" | "storage_path">,
    ) => {
      if (UI_PREVIEW_ENABLED) return;
      await purgeStatementSourceFile(importRecord);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statementImportKeys.all });
    },
  });
}
