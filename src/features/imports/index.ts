import type {
  StatementBalanceCheckStatus,
  StatementFileFormat,
  StatementMimeType,
  StatementOrder,
  StatementRowMatchStatus,
} from "@/contracts/backend";

import {
  buildLearnedCategoryMappings,
  categorizeStatementRow,
  type CategorizationSource,
  type LearnedCategoryFrequencies,
  type StatementCategoryRuleInput,
} from "./category-rules.ts";
import {
  computeRowFingerprint,
  normalizeNarrationForFingerprint,
  reconcileStatementRows,
  type ExistingLedgerTransaction,
  type ReconciledStatementRow,
} from "./deduplication.ts";
import {
  normalizeMerchantName,
  normalizeStatementRows,
  parseStatementAmount,
  parseStatementDate,
  verifyRunningBalances,
  type BalanceVerificationResult,
  type DateOrderPreference,
} from "./normalizer.ts";
import {
  parsePdfStatement,
} from "./pdf-parser.ts";
import {
  acceptValidatedNewRows,
  approveStatementRowAsNew,
  buildAccountReconciliationSummary,
  buildStatementCommitPayloadDigest,
  bulkAcceptAllStatementRows,
  commitStatementImportAtomically,
  detectTransferHints,
  editStatementRowDetails,
  generateStatementCommitIdempotencyKey,
  getRowBlockingFlags,
  hasBlockingRowIssue,
  linkStatementRowToExisting,
  MAX_STATEMENT_COMMIT_ROWS,
  skipStatementRow,
  TRANSFER_HINT_MAX_DAYS,
  undoStatementImportAtomically,
  validateStatementImportForCommit,
  type AccountReconciliationSummary,
  type CommitStatementImportResult,
  type CommitStatementImportRpcArgs,
  type ReconciliationLedgerCandidate,
  type StatementCommitReadiness,
  type StatementImportRpcInvoker,
  type StatementReviewBlocker,
  type StatementReviewBlockerReason,
  type TransferCandidateEntry,
  type TransferHintPair,
  type UndoStatementImportResult,
  type UndoStatementImportRpcArgs,
} from "./statement-commit.ts";
import {
  parseCsvStatement,
  parseXlsxStatement,
  sanitizeSpreadsheetCellText,
  validateStatementUpload,
  type ExtractedStatementRow,
  type StatementTemplateInput,
} from "./structured-parser.ts";

export {
  acceptValidatedNewRows,
  approveStatementRowAsNew,
  buildAccountReconciliationSummary,
  buildLearnedCategoryMappings,
  buildStatementCommitPayloadDigest,
  bulkAcceptAllStatementRows,
  categorizeStatementRow,
  commitStatementImportAtomically,
  computeRowFingerprint,
  detectTransferHints,
  editStatementRowDetails,
  generateStatementCommitIdempotencyKey,
  getRowBlockingFlags,
  hasBlockingRowIssue,
  linkStatementRowToExisting,
  MAX_STATEMENT_COMMIT_ROWS,
  normalizeMerchantName,
  normalizeNarrationForFingerprint,
  normalizeStatementRows,
  parseCsvStatement,
  parsePdfStatement,
  parseStatementAmount,
  parseStatementDate,
  parseXlsxStatement,
  reconcileStatementRows,
  sanitizeSpreadsheetCellText,
  skipStatementRow,
  TRANSFER_HINT_MAX_DAYS,
  undoStatementImportAtomically,
  validateStatementImportForCommit,
  validateStatementUpload,
  verifyRunningBalances,
};

export type {
  AccountReconciliationSummary,
  BalanceVerificationResult,
  CategorizationSource,
  CommitStatementImportResult,
  CommitStatementImportRpcArgs,
  DateOrderPreference,
  ExistingLedgerTransaction,
  ExtractedStatementRow,
  LearnedCategoryFrequencies,
  ReconciledStatementRow,
  ReconciliationLedgerCandidate,
  StatementCategoryRuleInput,
  StatementCommitReadiness,
  StatementImportRpcInvoker,
  StatementReviewBlocker,
  StatementReviewBlockerReason,
  StatementTemplateInput,
  TransferCandidateEntry,
  TransferHintPair,
  UndoStatementImportResult,
  UndoStatementImportRpcArgs,
};

export type CategorizedStatementRow = ReconciledStatementRow & {
  balanceVerified: boolean;
  categoryId: string;
  categoryMatchedPattern: string | null;
  categorySource: CategorizationSource;
};

export type StatementImportCounts = {
  conflictCount: number;
  invalidRowCount: number;
  matchedCount: number;
  newCount: number;
  probableCount: number;
  totalRows: number;
};

export type StatementImportPipelineSuccess = {
  balanceCheck: BalanceVerificationResult;
  counts: StatementImportCounts;
  currencyCode: string;
  fileHash: string;
  fileName: string;
  format: StatementFileFormat;
  headers: string[];
  invalidRows: { flags: string[]; raw: ExtractedStatementRow }[];
  mimeType: StatementMimeType;
  ok: true;
  pageCount?: number;
  requiresDateOrderConfirmation: boolean;
  rows: CategorizedStatementRow[];
  safeFileName: string;
  sheetName?: string;
  sheetNames?: string[];
  size: number;
  statementOrder: StatementOrder;
  status: "parsed" | "ready_for_review";
};

export type StatementImportPipelineFailure = {
  fileHash?: string;
  fileName: string;
  format?: StatementFileFormat;
  message: string;
  mimeType?: StatementMimeType;
  ok: false;
  reason: string;
  safeFileName?: string;
  size?: number;
  status: "failed" | "unsupported";
};

export type StatementImportPipelineResult =
  | StatementImportPipelineSuccess
  | StatementImportPipelineFailure;

export type ParseAndReconcileStatementInput = {
  accountId: string;
  bytes: Uint8Array;
  currencyCode: string;
  currencyScale?: number;
  dateOrder?: DateOrderPreference;
  existingTransactions?: readonly ExistingLedgerTransaction[];
  fileName: string;
  forStaging?: boolean;
  learnedMappings?: LearnedCategoryFrequencies;
  mimeType?: string | null;
  openingBalanceMinor?: number | null;
  template?: StatementTemplateInput;
  userRules?: readonly StatementCategoryRuleInput[];
};

export async function parseAndReconcileStatement(
  input: ParseAndReconcileStatementInput,
): Promise<StatementImportPipelineResult> {
  const validation = await validateStatementUpload({
    bytes: input.bytes,
    declaredMimeType: input.mimeType,
    fileName: input.fileName,
  });

  if (!validation.valid) {
    return {
      fileName: input.fileName,
      message: validation.message,
      ok: false,
      reason: validation.reason,
      status:
        validation.reason === "macro_enabled_workbook_blocked" ||
        validation.reason === "macro_or_unsupported_extension"
          ? "unsupported"
          : "failed",
    };
  }

  let headers: string[] = [];
  let extractedRows: ExtractedStatementRow[] = [];
  let pageCount: number | undefined;
  let sheetName: string | undefined;
  let sheetNames: string[] | undefined;

  if (validation.format === "csv") {
    const parsed = parseCsvStatement(input.bytes, { template: input.template });
    if (!parsed.ok) {
      return {
        fileHash: validation.fileHash,
        fileName: input.fileName,
        format: validation.format,
        message: parsed.message,
        mimeType: validation.mimeType,
        ok: false,
        reason: parsed.reason,
        safeFileName: validation.safeFileName,
        size: validation.size,
        status: parsed.status,
      };
    }
    headers = parsed.headers;
    extractedRows = parsed.rows;
  } else if (validation.format === "xlsx") {
    const parsed = await parseXlsxStatement(input.bytes, {
      template: input.template,
    });
    if (!parsed.ok) {
      return {
        fileHash: validation.fileHash,
        fileName: input.fileName,
        format: validation.format,
        message: parsed.message,
        mimeType: validation.mimeType,
        ok: false,
        reason: parsed.reason,
        safeFileName: validation.safeFileName,
        size: validation.size,
        status: parsed.status,
      };
    }
    headers = parsed.headers;
    extractedRows = parsed.rows;
    sheetName = parsed.sheetName;
    sheetNames = parsed.sheetNames;
  } else {
    const parsed = await parsePdfStatement(input.bytes, {
      template: input.template,
    });
    if (!parsed.ok) {
      return {
        fileHash: validation.fileHash,
        fileName: input.fileName,
        format: validation.format,
        message: parsed.message,
        mimeType: validation.mimeType,
        ok: false,
        reason: parsed.reason,
        safeFileName: validation.safeFileName,
        size: validation.size,
        status: parsed.status,
      };
    }
    headers = parsed.headers;
    extractedRows = parsed.rows;
    pageCount = parsed.pageCount;
  }

  const resolvedDateOrder: DateOrderPreference | undefined =
    input.dateOrder ??
    (input.template?.dateFormat === "DMY" || input.template?.dateFormat === "MDY"
      ? input.template.dateFormat
      : undefined);

  const normalized = normalizeStatementRows(extractedRows, {
    currencyCode: input.currencyCode,
    currencyScale: input.currencyScale,
    dateOrder: resolvedDateOrder,
    openingBalanceMinor: input.openingBalanceMinor,
  });

  if (input.forStaging && (normalized.invalidRows.length > 0 || normalized.rows.length === 0)) {
    const count = normalized.invalidRows.length;
    const firstRow = normalized.invalidRows[0]?.raw.rowIndex;
    return {
      fileHash: validation.fileHash,
      fileName: input.fileName,
      format: validation.format,
      message: normalized.requiresDateOrderConfirmation
        ? "Confirm the statement's date order before importing."
        : count > 0
          ? `Could not read ${count} transaction row${count === 1 ? "" : "s"}${firstRow === undefined ? "" : ` (first at data row ${firstRow + 1})`}. Check the date and amount columns or export a fresh statement. No transactions were imported.`
          : "No transaction rows were found. Check the workbook sheet or export a fresh statement.",
      mimeType: validation.mimeType,
      ok: false,
      reason: count > 0 ? "unparsed_statement_rows" : "no_rows",
      safeFileName: validation.safeFileName,
      size: validation.size,
      status: "failed",
    };
  }

  const reconciled = reconcileStatementRows({
    accountId: input.accountId,
    currencyScale: input.currencyScale,
    existingTransactions: input.existingTransactions ?? [],
    rows: normalized.rows,
    statementOrder: normalized.statementOrder,
  });

  const mismatchRowIndices = new Set(
    normalized.balanceCheck.mismatches.map((m) => m.rowIndex),
  );
  const balanceAllVerified = normalized.balanceCheck.status === "verified";

  const categorizedRows: CategorizedStatementRow[] = reconciled.map((row) => {
    const cat = categorizeStatementRow({
      learnedMappings: input.learnedMappings,
      narration: row.narration,
      normalizedMerchant: row.normalizedMerchant,
      type: row.type,
      userRules: input.userRules,
    });
    return {
      ...row,
      balanceVerified:
        balanceAllVerified &&
        row.balanceMinor !== null &&
        !mismatchRowIndices.has(row.rowIndex),
      categoryId: cat.categoryId,
      categoryMatchedPattern: cat.matchedPattern,
      categorySource: cat.source,
    };
  });

  const countByStatus = (status: StatementRowMatchStatus) =>
    categorizedRows.filter((row) => row.matchStatus === status).length;

  const counts: StatementImportCounts = {
    conflictCount: countByStatus("conflict"),
    invalidRowCount: normalized.invalidRows.length,
    matchedCount: countByStatus("matched"),
    newCount: countByStatus("new"),
    probableCount: countByStatus("probable_match"),
    totalRows: categorizedRows.length,
  };

  return {
    balanceCheck: normalized.balanceCheck,
    counts,
    currencyCode: input.currencyCode,
    fileHash: validation.fileHash,
    fileName: input.fileName,
    format: validation.format,
    headers,
    invalidRows: normalized.invalidRows,
    mimeType: validation.mimeType,
    ok: true,
    pageCount,
    requiresDateOrderConfirmation: normalized.requiresDateOrderConfirmation,
    rows: categorizedRows,
    safeFileName: validation.safeFileName,
    sheetName,
    sheetNames,
    size: validation.size,
    statementOrder: normalized.statementOrder,
    status: normalized.requiresDateOrderConfirmation ? "parsed" : "ready_for_review",
  };
}

export const parseAndMatchStatement = parseAndReconcileStatement;

export type {
  StatementBalanceCheckStatus,
  StatementFileFormat,
  StatementMimeType,
  StatementOrder,
  StatementRowMatchStatus,
};
