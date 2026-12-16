import * as Crypto from "expo-crypto";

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
  buildLearnedCategoryMappings,
  categorizeStatementRow,
  commitStatementImportAtomically,
  generateStatementCommitIdempotencyKey,
  parseAndReconcileStatement,
  undoStatementImportAtomically,
  type CommitStatementImportResult,
  type ExistingLedgerTransaction,
  type StatementImportPipelineResult,
  type StatementTemplateInput,
  type UndoStatementImportResult,
} from "@/features/imports";
import { fetchAllTransactionPages } from "@/features/transactions/analytics";
import { BackendError, toBackendError } from "@/services/backend/errors";

import { supabaseClient } from "./supabase-client";

export const STATEMENT_IMPORT_BUCKET = "statement-imports" as const;

function importsTable() {
  return supabaseClient.from("statement_imports");
}

function importRowsTable() {
  return supabaseClient.from("statement_import_rows");
}

function templatesTable() {
  return supabaseClient.from("bank_statement_templates");
}

function categoryRulesTable() {
  return supabaseClient.from("category_rules");
}

function reconciliationLinksTable() {
  return supabaseClient.from("reconciliation_links");
}

export function statementStoragePath({
  filename,
  importId,
  userId,
  workspaceId,
}: {
  filename: string;
  importId: string;
  userId: string;
  workspaceId: string;
}): string {
  const safeName = filename.replaceAll("/", "-").replaceAll("\\", "-");
  return `${userId}/${workspaceId}/${importId}/${safeName}`;
}

export async function listStatementImports(
  workspaceId: string,
  accountId?: string,
): Promise<StatementImportContract[]> {
  let query = importsTable()
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (accountId) {
    query = query.eq("account_id", accountId);
  }

  const { data, error } = await query;
  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function listStatementImportRows(
  importId: string,
): Promise<StatementImportRowContract[]> {
  const { data, error } = await importRowsTable()
    .select("*")
    .eq("import_id", importId)
    .order("row_index", { ascending: true });

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function findDuplicateStatementImport(params: {
  accountId: string;
  fileHash: string;
  userId: string;
}): Promise<StatementImportContract | null> {
  const { data, error } = await importsTable()
    .select("*")
    .eq("user_id", params.userId)
    .eq("account_id", params.accountId)
    .eq("file_hash", params.fileHash)
    .maybeSingle();

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? null;
}

export async function listBankStatementTemplates(
  workspaceId: string,
): Promise<BankStatementTemplateContract[]> {
  const { data, error } = await templatesTable()
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("bank_name", { ascending: true });

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function saveBankStatementTemplate(input: {
  accountId?: string | null;
  bankName: string;
  columnMapping: StatementColumnMapping;
  dateFormat?: "DMY" | "MDY" | "YMD" | null;
  delimiter?: string | null;
  fileFormat: StatementFileFormat;
  headerRowIndex?: number | null;
  sheetName?: string | null;
  templateName: string;
  userId: string;
  workspaceId: string;
}): Promise<BankStatementTemplateContract> {
  const { data, error } = await templatesTable()
    .insert({
      account_id: input.accountId ?? null,
      bank_name: input.bankName.trim(),
      column_mapping: input.columnMapping,
      date_format: input.dateFormat ?? null,
      delimiter: input.delimiter ?? null,
      file_format: input.fileFormat,
      header_row_index: input.headerRowIndex ?? null,
      sheet_name: input.sheetName ?? null,
      template_name: input.templateName.trim(),
      user_id: input.userId,
      workspace_id: input.workspaceId,
    })
    .select("*")
    .single();

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  return data;
}

export async function deleteBankStatementTemplate(templateId: string): Promise<void> {
  const { error } = await templatesTable().delete().eq("id", templateId);
  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
}

export async function listCategoryRules(
  workspaceId: string,
): Promise<CategoryRuleContract[]> {
  const { data, error } = await categoryRulesTable()
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function createCategoryRule(input: {
  categoryId: string;
  isActive?: boolean;
  matchType?: CategoryRuleMatchType;
  pattern: string;
  priority?: number;
  transactionType?: TransactionType | null;
  userId: string;
  workspaceId: string;
}): Promise<CategoryRuleContract> {
  const { data, error } = await categoryRulesTable()
    .insert({
      category_id: input.categoryId,
      is_active: input.isActive ?? true,
      match_type: input.matchType ?? "contains",
      pattern: input.pattern.trim(),
      priority: input.priority ?? 100,
      transaction_type: input.transactionType ?? null,
      user_id: input.userId,
      workspace_id: input.workspaceId,
    })
    .select("*")
    .single();

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  return data;
}

export async function updateCategoryRule(
  ruleId: string,
  updates: Partial<{
    categoryId: string;
    isActive: boolean;
    matchType: CategoryRuleMatchType;
    pattern: string;
    priority: number;
    transactionType: TransactionType | null;
  }>,
): Promise<CategoryRuleContract> {
  const payload: Record<string, unknown> = {};
  if (updates.categoryId !== undefined) payload.category_id = updates.categoryId;
  if (updates.isActive !== undefined) payload.is_active = updates.isActive;
  if (updates.matchType !== undefined) payload.match_type = updates.matchType;
  if (updates.pattern !== undefined) payload.pattern = updates.pattern.trim();
  if (updates.priority !== undefined) payload.priority = updates.priority;
  if (updates.transactionType !== undefined) {
    payload.transaction_type = updates.transactionType;
  }

  const { data, error } = await categoryRulesTable()
    .update(payload)
    .eq("id", ruleId)
    .select("*")
    .single();

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  return data;
}

export async function deleteCategoryRule(ruleId: string): Promise<void> {
  const { error } = await categoryRulesTable().delete().eq("id", ruleId);
  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
}

export async function listReconciliationLinks(
  workspaceId: string,
  importId?: string,
): Promise<ReconciliationLinkContract[]> {
  let query = reconciliationLinksTable()
    .select("*")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });

  if (importId) {
    query = query.eq("import_id", importId);
  }

  const { data, error } = await query;
  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function purgeStatementSourceFile(
  importRecord: Pick<StatementImportContract, "id" | "storage_path">,
): Promise<void> {
  if (!importRecord.storage_path) return;
  await supabaseClient.storage
    .from(STATEMENT_IMPORT_BUCKET)
    .remove([importRecord.storage_path]);

  const { error } = await importsTable()
    .update({ source_retained: false, storage_path: null })
    .eq("id", importRecord.id);

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
}

export async function stageStatementImport(input: {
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
  userId: string;
  workspaceId: string;
}): Promise<{
  pipeline: StatementImportPipelineResult;
  rows: StatementImportRowContract[];
  statementImport: StatementImportContract | null;
}> {
  const [userRules] = await Promise.all([listCategoryRules(input.workspaceId)]);

  const templateInput: StatementTemplateInput | undefined = input.template
    ? {
        columnMapping: input.template.column_mapping,
        dateFormat: input.template.date_format,
        delimiter: input.template.delimiter,
        headerRowIndex: input.template.header_row_index,
        sheetName: input.template.sheet_name,
      }
    : undefined;

  const pipeline = await parseAndReconcileStatement({
    accountId: input.accountId,
    bytes: input.bytes,
    currencyCode: input.currencyCode,
    dateOrder: input.dateOrder,
    existingTransactions: input.existingTransactions,
    fileName: input.fileName,
    forStaging: true,
    learnedMappings: buildLearnedCategoryMappings(input.existingTransactions),
    mimeType: input.mimeType,
    openingBalanceMinor: input.openingBalanceMinor,
    template: templateInput,
    userRules,
  });

  if (!pipeline.ok) {
    return { pipeline, rows: [], statementImport: null };
  }

  const duplicate = await findDuplicateStatementImport({
    accountId: input.accountId,
    fileHash: pipeline.fileHash,
    userId: input.userId,
  });
  if (duplicate) {
    throw new BackendError({
      code: "CONFLICT",
      message: "This exact bank statement file was already imported for this account.",
    });
  }

  const importId = Crypto.randomUUID();
  const retain = Boolean(input.retainSourceFile);
  let storagePath: string | null = null;

  if (retain) {
    storagePath = statementStoragePath({
      filename: pipeline.safeFileName,
      importId,
      userId: input.userId,
      workspaceId: input.workspaceId,
    });
    const { error: uploadError } = await supabaseClient.storage
      .from(STATEMENT_IMPORT_BUCKET)
      .upload(storagePath, input.bytes, {
        cacheControl: "3600",
        contentType: pipeline.mimeType,
        upsert: false,
      });
    if (uploadError) {
      throw toBackendError(uploadError, "ATTACHMENT_UPLOAD_FAILED");
    }
  }

  const { data: createdImport, error: importError } = await importsTable()
    .insert({
      account_id: input.accountId,
      balance_check_details: {
        checkedTransitions: pipeline.balanceCheck.checkedTransitions,
        mismatches: pipeline.balanceCheck.mismatches,
        reason: pipeline.balanceCheck.reason,
      },
      balance_check_status: pipeline.balanceCheck.status,
      conflict_count: pipeline.counts.conflictCount,
      currency_code: input.currencyCode,
      failure_reason: null,
      file_hash: pipeline.fileHash,
      file_name: pipeline.fileName.slice(0, 255),
      file_size_bytes: pipeline.size,
      id: importId,
      matched_count: pipeline.counts.matchedCount,
      mime_type: pipeline.mimeType,
      new_count: pipeline.counts.newCount,
      probable_count: pipeline.counts.probableCount,
      source_retained: retain,
      statement_order: pipeline.statementOrder,
      status: pipeline.status,
      storage_bucket: STATEMENT_IMPORT_BUCKET,
      storage_path: storagePath,
      template_id: input.template?.id ?? null,
      total_rows: pipeline.counts.totalRows,
      user_id: input.userId,
      workspace_id: input.workspaceId,
    })
    .select("*")
    .single();

  if (importError) {
    if (storagePath) {
      await supabaseClient.storage
        .from(STATEMENT_IMPORT_BUCKET)
        .remove([storagePath])
        .catch(() => undefined);
    }
    throw toBackendError(importError, "TRANSACTION_WRITE_FAILED");
  }

  if (pipeline.rows.length === 0) {
    return { pipeline, rows: [], statementImport: createdImport };
  }

  const rowInserts = pipeline.rows.map((row) => ({
    account_id: input.accountId,
    amount: row.amount,
    amount_minor: row.amountMinor,
    balance: row.balance,
    balance_minor: row.balanceMinor,
    balance_verified: row.balanceVerified,
    category_id: row.categoryId,
    category_source: row.categorySource,
    committed_transaction_id: null,
    currency_code: row.currencyCode,
    fingerprint: row.fingerprint,
    import_id: createdImport.id,
    match_confidence: row.matchConfidence,
    match_status: row.matchStatus,
    matched_transaction_id: row.matchedTransactionId,
    narration: row.narration,
    normalized_merchant: row.normalizedMerchant,
    occurrence_index: row.occurrenceIndex,
    raw_description: row.rawDescription,
    review_decision: row.matchStatus === "new" ? ("approved" as const) : ("pending" as const),
    row_index: row.rowIndex,
    transaction_date: row.transactionDate,
    type: row.type,
    user_id: input.userId,
    validation_flags: row.validationFlags,
    value_date: row.valueDate,
    workspace_id: input.workspaceId,
  }));

  const { data: savedRows, error: rowsError } = await importRowsTable()
    .insert(rowInserts)
    .select("*")
    .order("row_index", { ascending: true });

  if (rowsError) {
    throw toBackendError(rowsError, "TRANSACTION_WRITE_FAILED");
  }

  return {
    pipeline,
    rows: savedRows ?? [],
    statementImport: createdImport,
  };
}

export async function listStatementImportRowsForAccount(
  workspaceId: string,
  accountId: string,
): Promise<StatementImportRowContract[]> {
  const { data, error } = await importRowsTable()
    .select("*")
    .eq("workspace_id", workspaceId)
    .eq("account_id", accountId)
    .order("transaction_date", { ascending: false })
    .order("row_index", { ascending: true });

  if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
  return data ?? [];
}

export async function listExistingTransactionsForImport(
  workspaceId: string,
  accountId?: string,
): Promise<(TransactionRecord & { fingerprint?: string | null })[]> {
  const [transactions, links] = await Promise.all([
    fetchAllTransactionPages<TransactionRecord>(async (from, to) => {
      let query = supabaseClient
        .from("transactions")
        .select("*")
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .neq("lifecycle", "deleted")
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to);

      if (accountId) {
        query = query.eq("account_id", accountId);
      }

      const { data, error } = await query;
      if (error) throw toBackendError(error, "TRANSACTION_READ_FAILED");
      return data ?? [];
    }),
    listReconciliationLinks(workspaceId),
  ]);

  const fingerprintByTxId = new Map<string, string>();
  for (const link of links) {
    if (link.link_status !== "unlinked" && !fingerprintByTxId.has(link.transaction_id)) {
      fingerprintByTxId.set(link.transaction_id, link.fingerprint);
    }
  }

  return transactions.map((tx) => ({
    ...tx,
    fingerprint: fingerprintByTxId.get(tx.id) ?? null,
  }));
}

export async function updateStatementImportRow(
  rowId: string,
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
  }>,
): Promise<StatementImportRowContract> {
  const { data, error } = await importRowsTable()
    .update(updates)
    .eq("id", rowId)
    .select("*")
    .single();

  if (error) throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  return data;
}

export async function updateStatementImportRowsBatch(
  updates: readonly {
    patch: Partial<{
      category_id: string;
      category_source: StatementImportRowContract["category_source"];
      match_confidence: number;
      match_status: StatementRowMatchStatus;
      matched_transaction_id: string | null;
      narration: string;
      review_decision: StatementRowReviewDecision;
      validation_flags: string[];
    }>;
    rowId: string;
  }[],
): Promise<StatementImportRowContract[]> {
  if (updates.length === 0) return [];
  const results = await Promise.all(
    updates.map((item) => updateStatementImportRow(item.rowId, item.patch)),
  );
  return results;
}

export async function reapplyCategoryRulesToImport(params: {
  existingTransactions: readonly (ExistingLedgerTransaction & {
    category_id: string;
  })[];
  rows: readonly StatementImportRowContract[];
  workspaceId: string;
}): Promise<StatementImportRowContract[]> {
  const rules = await listCategoryRules(params.workspaceId);
  const learnedMappings = buildLearnedCategoryMappings(params.existingTransactions);

  const patches = params.rows
    .filter((row) => !row.committed_transaction_id)
    .map((row) => {
      const cat = categorizeStatementRow({
        learnedMappings,
        narration: row.narration,
        normalizedMerchant: row.normalized_merchant,
        type: row.type,
        userRules: rules,
      });
      return {
        patch: {
          category_id: cat.categoryId,
          category_source: cat.source,
        },
        rowId: row.id,
      };
    });

  return updateStatementImportRowsBatch(patches);
}

export async function commitStatementImport(params: {
  exchangeRate?: number;
  idempotencyKey?: string;
  importRecord: StatementImportContract;
  rows: readonly StatementImportRowContract[];
  workspaceId: string;
}): Promise<CommitStatementImportResult> {
  return commitStatementImportAtomically({
    balanceCheckStatus: params.importRecord.balance_check_status,
    exchangeRate: params.exchangeRate,
    idempotencyKey:
      params.idempotencyKey ??
      generateStatementCommitIdempotencyKey(params.importRecord.id),
    importRecord: params.importRecord,
    invokeRpc: async (fnName, rpcParams) => {
      if (fnName === "commit_statement_import") {
        const res = await supabaseClient.rpc(
          "commit_statement_import",
          rpcParams as {
            p_exchange_rate?: number;
            p_idempotency_key: string;
            p_import_id: string;
            p_workspace_id: string;
          },
        );
        return res;
      }
      const res = await supabaseClient.rpc(
        "undo_statement_import",
        rpcParams as {
          p_import_id: string;
          p_workspace_id?: string | null;
        },
      );
      return res;
    },
    rows: params.rows,
    workspaceId: params.workspaceId,
  });
}

export async function undoStatementImport(params: {
  importId: string;
  workspaceId: string;
}): Promise<UndoStatementImportResult> {
  return undoStatementImportAtomically({
    importId: params.importId,
    invokeRpc: async (fnName, rpcParams) => {
      if (fnName === "undo_statement_import") {
        const res = await supabaseClient.rpc(
          "undo_statement_import",
          rpcParams as {
            p_import_id: string;
            p_workspace_id?: string | null;
          },
        );
        return res;
      }
      const res = await supabaseClient.rpc(
        "commit_statement_import",
        rpcParams as {
          p_exchange_rate?: number;
          p_idempotency_key: string;
          p_import_id: string;
          p_workspace_id: string;
        },
      );
      return res;
    },
    workspaceId: params.workspaceId,
  });
}
