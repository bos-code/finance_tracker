import type {
  ReconciliationLinkContract,
  StatementBalanceCheckStatus,
  StatementImportContract,
  StatementImportRowContract,
  TransactionType,
} from "@/contracts/backend";

import { BackendError, toBackendError } from "../../services/backend/errors.ts";
import { sumAmountsExact, toMinorUnits } from "../../utils/money.ts";
import { sha256HexString } from "./crypto-utils.ts";

export const MAX_STATEMENT_COMMIT_ROWS = 500;
export const TRANSFER_HINT_MAX_DAYS = 2;

const BLOCKING_ROW_FLAGS = new Set([
  "balance_failed",
  "error",
  "invalid_date",
  "ambiguous_date",
  "invalid_amount",
  "missing_or_zero_amount",
  "dual_debit_credit",
]);

const TRANSFER_KEYWORDS = [
  "transfer",
  "trf",
  "nip",
  "internal",
  "self",
  "own account",
  "savings",
  "sweep",
];

export type StatementReviewBlockerReason =
  | "probable_match_pending"
  | "conflict_pending"
  | "new_row_pending"
  | "balance_failed"
  | "row_error"
  | "missing_link_target"
  | "invalid_fields"
  | "batch_limit_exceeded"
  | "nothing_to_commit";

export type StatementReviewBlocker = {
  message: string;
  reason: StatementReviewBlockerReason;
  rowId: string | null;
  rowIndex: number | null;
};

export type StatementCommitReadiness = {
  actionableCount: number;
  approvedNewCount: number;
  blockers: StatementReviewBlocker[];
  canBulkAcceptAll: boolean;
  canCommit: boolean;
  linkedCount: number;
  pendingCount: number;
  skippedCount: number;
};

export type CommitStatementImportRpcArgs = {
  p_exchange_rate?: number;
  p_idempotency_key: string;
  p_import_id: string;
  p_workspace_id: string;
};

export type UndoStatementImportRpcArgs = {
  p_import_id: string;
  p_workspace_id: string;
};

export type StatementImportRpcInvoker = (
  fnName: "commit_statement_import" | "undo_statement_import",
  params: CommitStatementImportRpcArgs | UndoStatementImportRpcArgs,
) => Promise<{
  data: unknown;
  error: unknown;
}>;

export type CommitStatementImportResult = {
  createdCount: number;
  createdTransactionIds: string[];
  importRecord: StatementImportContract;
  linkedCount: number;
  replayed: boolean;
  skippedCount: number;
};

export type UndoStatementImportResult = {
  deletedCount: number;
  importRecord: StatementImportContract;
  preservedLinkedCount: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isValidIsoDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function daysBetweenIsoDates(a: string, b: string): number {
  const msA = Date.parse(`${a.slice(0, 10)}T00:00:00Z`);
  const msB = Date.parse(`${b.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return Infinity;
  return Math.round(Math.abs(msA - msB) / 86_400_000);
}

export function getRowBlockingFlags(
  row: Pick<StatementImportRowContract, "validation_flags">,
): string[] {
  return (row.validation_flags ?? []).filter((flag) =>
    BLOCKING_ROW_FLAGS.has(flag),
  );
}

export function hasBlockingRowIssue(
  row: Pick<
    StatementImportRowContract,
    "balance_verified" | "match_status" | "review_decision" | "validation_flags"
  >,
  balanceCheckStatus?: StatementBalanceCheckStatus,
): boolean {
  if (row.review_decision === "skipped") return false;
  if (getRowBlockingFlags(row).length > 0) return true;
  if (balanceCheckStatus === "failed" && !row.balance_verified) return true;
  if (
    (row.match_status === "probable_match" || row.match_status === "conflict") &&
    row.review_decision === "pending"
  ) {
    return true;
  }
  return false;
}

export function validateStatementImportForCommit(
  rows: readonly StatementImportRowContract[],
  options: { balanceCheckStatus?: StatementBalanceCheckStatus } = {},
): StatementCommitReadiness {
  const blockers: StatementReviewBlocker[] = [];
  let canBulkAcceptAll = true;
  let approvedNewCount = 0;
  let linkedCount = 0;
  let skippedCount = 0;
  let pendingCount = 0;

  for (const row of rows) {
    if (row.review_decision === "skipped") {
      skippedCount += 1;
      continue;
    }

    const blockingFlags = getRowBlockingFlags(row);
    const hasBalanceFailure =
      blockingFlags.includes("balance_failed") ||
      (options.balanceCheckStatus === "failed" && !row.balance_verified);
    const hasErrorFlag = blockingFlags.some((f) => f !== "balance_failed");

    if (row.match_status === "probable_match" && row.review_decision === "pending") {
      canBulkAcceptAll = false;
      pendingCount += 1;
      blockers.push({
        message: `Row ${row.row_index + 1} (${row.narration}) is a probable match and must be linked, marked new, or skipped.`,
        reason: "probable_match_pending",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    if (row.match_status === "conflict" && row.review_decision === "pending") {
      canBulkAcceptAll = false;
      pendingCount += 1;
      blockers.push({
        message: `Row ${row.row_index + 1} (${row.narration}) conflicts with an existing record and must be resolved or skipped.`,
        reason: "conflict_pending",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    if (hasBalanceFailure) {
      canBulkAcceptAll = false;
      blockers.push({
        message: `Row ${row.row_index + 1} (${row.narration}) failed running-balance verification and must be skipped or corrected.`,
        reason: "balance_failed",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    if (hasErrorFlag) {
      canBulkAcceptAll = false;
      blockers.push({
        message: `Row ${row.row_index + 1} (${row.narration}) has validation errors (${blockingFlags.join(", ")}).`,
        reason: "row_error",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    if (
      !isValidIsoDate(row.transaction_date) ||
      row.amount_minor <= 0 ||
      !row.narration.trim() ||
      !row.category_id.trim()
    ) {
      canBulkAcceptAll = false;
      blockers.push({
        message: `Row ${row.row_index + 1} is missing a valid date, positive amount, narration, or category.`,
        reason: "invalid_fields",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    if (row.match_status === "new") {
      if (row.review_decision === "pending") {
        pendingCount += 1;
        blockers.push({
          message: `Row ${row.row_index + 1} (${row.narration}) has not been approved or skipped.`,
          reason: "new_row_pending",
          rowId: row.id,
          rowIndex: row.row_index,
        });
      } else {
        approvedNewCount += 1;
      }
      continue;
    }

    // matched, or approved probable_match/conflict linking to an existing tx
    if (!row.matched_transaction_id) {
      canBulkAcceptAll = false;
      blockers.push({
        message: `Row ${row.row_index + 1} (${row.narration}) is missing a linked transaction ID.`,
        reason: "missing_link_target",
        rowId: row.id,
        rowIndex: row.row_index,
      });
      continue;
    }

    linkedCount += 1;
  }

  const actionableCount = approvedNewCount + linkedCount;
  if (actionableCount > MAX_STATEMENT_COMMIT_ROWS) {
    blockers.push({
      message: `Commit batch has ${actionableCount} rows, exceeding the ${MAX_STATEMENT_COMMIT_ROWS}-row atomic commit cap.`,
      reason: "batch_limit_exceeded",
      rowId: null,
      rowIndex: null,
    });
  }

  if (rows.length > 0 && actionableCount === 0 && blockers.length === 0) {
    blockers.push({
      message: "Select at least one row to import or link before committing.",
      reason: "nothing_to_commit",
      rowId: null,
      rowIndex: null,
    });
  }

  return {
    actionableCount,
    approvedNewCount,
    blockers,
    canBulkAcceptAll,
    canCommit: blockers.length === 0 && actionableCount > 0,
    linkedCount,
    pendingCount,
    skippedCount,
  };
}

/**
 * Bulk-accepts all rows ONLY when zero ambiguous (`probable_match`, `conflict`),
 * `balance_failed`, or `error` rows remain unresolved.
 */
export function bulkAcceptAllStatementRows(
  rows: readonly StatementImportRowContract[],
  options: { balanceCheckStatus?: StatementBalanceCheckStatus } = {},
): StatementImportRowContract[] {
  const readiness = validateStatementImportForCommit(rows, options);
  if (!readiness.canBulkAcceptAll) {
    const firstIssue = readiness.blockers.find(
      (b) =>
        b.reason === "probable_match_pending" ||
        b.reason === "conflict_pending" ||
        b.reason === "balance_failed" ||
        b.reason === "row_error" ||
        b.reason === "invalid_fields" ||
        b.reason === "missing_link_target",
    );
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message:
        firstIssue?.message ??
        "Review or skip all ambiguous, conflict, and flagged rows before bulk accepting.",
    });
  }

  return rows.map((row) =>
    row.review_decision === "skipped"
      ? row
      : { ...row, review_decision: "approved" },
  );
}

/**
 * Approves ONLY validated, non-flagged `new` rows so ambiguous or failed rows
 * stay untouched for explicit per-row review.
 */
export function acceptValidatedNewRows(
  rows: readonly StatementImportRowContract[],
  options: { balanceCheckStatus?: StatementBalanceCheckStatus } = {},
): StatementImportRowContract[] {
  return rows.map((row) => {
    if (row.match_status !== "new" || row.review_decision === "skipped") {
      return row;
    }
    const blockingFlags = getRowBlockingFlags(row);
    const hasBalanceFailure =
      blockingFlags.includes("balance_failed") ||
      (options.balanceCheckStatus === "failed" && !row.balance_verified);
    if (blockingFlags.length > 0 || hasBalanceFailure) {
      return row;
    }
    if (
      !isValidIsoDate(row.transaction_date) ||
      row.amount_minor <= 0 ||
      !row.narration.trim() ||
      !row.category_id.trim()
    ) {
      return row;
    }
    return { ...row, review_decision: "approved" };
  });
}

/** Links a `matched` or `probable_match` row to an existing manual/ledger transaction (zero new ledger rows). */
export function linkStatementRowToExisting(
  row: StatementImportRowContract,
  transactionId: string,
): StatementImportRowContract {
  const cleanId = transactionId.trim();
  if (!cleanId) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Choose an existing transaction to link this row to.",
    });
  }
  return {
    ...row,
    matched_transaction_id: cleanId,
    review_decision: "approved",
  };
}

/** Promotes a reviewed row to `new` so commit will create a `statement_import` transaction. */
export function approveStatementRowAsNew(
  row: StatementImportRowContract,
): StatementImportRowContract {
  const blockingFlags = getRowBlockingFlags(row);
  if (blockingFlags.length > 0) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: `Resolve row flags (${blockingFlags.join(", ")}) before approving as new.`,
    });
  }
  return {
    ...row,
    match_confidence: 0,
    match_status: "new",
    matched_transaction_id: null,
    review_decision: "approved",
  };
}

export function skipStatementRow(
  row: StatementImportRowContract,
): StatementImportRowContract {
  return {
    ...row,
    review_decision: "skipped",
  };
}

export function editStatementRowDetails(
  row: StatementImportRowContract,
  patch: {
    amount?: number;
    categoryId?: string;
    clearBalanceFailureFlag?: boolean;
    clearErrorFlags?: boolean;
    narration?: string;
    transactionDate?: string;
    type?: TransactionType;
  },
  currencyScale = 2,
): StatementImportRowContract {
  const nextNarration =
    patch.narration !== undefined
      ? patch.narration.trim().slice(0, 500)
      : row.narration;
  const nextCategoryId =
    patch.categoryId !== undefined
      ? patch.categoryId.trim().slice(0, 64)
      : row.category_id;
  const nextDate =
    patch.transactionDate !== undefined
      ? patch.transactionDate.trim()
      : row.transaction_date;
  const nextType = patch.type ?? row.type;

  let nextAmount = row.amount;
  let nextAmountMinor = row.amount_minor;
  if (patch.amount !== undefined) {
    if (!Number.isFinite(patch.amount) || patch.amount <= 0) {
      throw new BackendError({
        code: "VALIDATION_FAILED",
        message: "Statement row amount must be greater than zero.",
      });
    }
    nextAmountMinor = toMinorUnits(patch.amount, currencyScale);
    nextAmount = patch.amount;
  }

  if (!nextNarration) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Narration cannot be empty.",
    });
  }
  if (!nextCategoryId) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Select a valid category.",
    });
  }
  if (!isValidIsoDate(nextDate)) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Date must use YYYY-MM-DD format.",
    });
  }

  let nextFlags = [...(row.validation_flags ?? [])];
  if (patch.clearErrorFlags) {
    nextFlags = nextFlags.filter(
      (flag) =>
        flag !== "error" &&
        flag !== "invalid_date" &&
        flag !== "ambiguous_date" &&
        flag !== "invalid_amount" &&
        flag !== "missing_or_zero_amount",
    );
  }
  if (patch.clearBalanceFailureFlag) {
    nextFlags = nextFlags.filter((flag) => flag !== "balance_failed");
  }

  return {
    ...row,
    amount: nextAmount,
    amount_minor: nextAmountMinor,
    category_id: nextCategoryId,
    category_source:
      patch.categoryId !== undefined && patch.categoryId !== row.category_id
        ? "user_rule"
        : row.category_source,
    narration: nextNarration,
    transaction_date: nextDate,
    type: nextType,
    validation_flags: nextFlags,
  };
}

export function buildStatementCommitPayloadDigest(
  importId: string,
  workspaceId: string,
  rows: readonly StatementImportRowContract[],
): string {
  const ordered = [...rows].sort((a, b) => a.row_index - b.row_index);
  const canonical = ordered
    .map((r) =>
      [
        r.id,
        String(r.row_index),
        r.match_status,
        r.review_decision,
        r.matched_transaction_id ?? "",
        r.category_id,
        r.narration,
        String(r.amount_minor),
        r.transaction_date,
        r.type,
      ].join(":"),
    )
    .join("|");
  return sha256HexString(`${importId}|${workspaceId}|${canonical}`);
}

export function generateStatementCommitIdempotencyKey(importId: string): string {
  const token = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `stmt_batch:${importId.slice(0, 16)}:${token}`;
}

export async function commitStatementImportAtomically(params: {
  balanceCheckStatus?: StatementBalanceCheckStatus;
  exchangeRate?: number;
  idempotencyKey: string;
  importRecord: StatementImportContract;
  invokeRpc: StatementImportRpcInvoker;
  rows: readonly StatementImportRowContract[];
  workspaceId: string;
}): Promise<CommitStatementImportResult> {
  if (!params.workspaceId || params.importRecord.workspace_id !== params.workspaceId) {
    throw new BackendError({
      code: "PERMISSION_DENIED",
      message: "Statement import does not belong to the active workspace.",
    });
  }

  const key = params.idempotencyKey.trim();
  if (key.length < 8 || key.length > 128) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Statement commit idempotency key is invalid.",
    });
  }

  const readiness = validateStatementImportForCommit(params.rows, {
    balanceCheckStatus:
      params.balanceCheckStatus ?? params.importRecord.balance_check_status,
  });
  if (!readiness.canCommit) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message:
        readiness.blockers[0]?.message ??
        "Resolve all pending or flagged statement rows before committing.",
    });
  }

  const { data, error } = await params.invokeRpc("commit_statement_import", {
    p_exchange_rate: params.exchangeRate ?? 1,
    p_idempotency_key: key,
    p_import_id: params.importRecord.id,
    p_workspace_id: params.workspaceId,
  });

  if (error) {
    const mapped = toBackendError(error, "TRANSACTION_WRITE_FAILED");
    const rawMsg =
      isRecord(error) && typeof error.message === "string"
        ? error.message.toLowerCase()
        : "";
    if (mapped.code === "CONFLICT" && rawMsg.includes("idempotency")) {
      throw new BackendError({
        cause: error,
        code: "CONFLICT",
        message:
          "This statement batch was already committed with different row selections. Refresh the import before retrying.",
      });
    }
    throw mapped;
  }

  if (!isRecord(data) || !isRecord(data.import)) {
    throw new BackendError({
      code: "TRANSACTION_WRITE_FAILED",
      message: "Statement commit returned an incomplete server response.",
    });
  }

  return {
    createdCount: Number(data.created_count ?? 0),
    createdTransactionIds: Array.isArray(data.created_transaction_ids)
      ? data.created_transaction_ids.map(String)
      : [],
    importRecord: data.import as unknown as StatementImportContract,
    linkedCount: Number(data.linked_count ?? 0),
    replayed: Boolean(data.replayed),
    skippedCount: Number(data.skipped_count ?? 0),
  };
}

export async function undoStatementImportAtomically(params: {
  importId: string;
  invokeRpc: StatementImportRpcInvoker;
  workspaceId: string;
}): Promise<UndoStatementImportResult> {
  if (!params.importId || !params.workspaceId) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Import ID and workspace ID are required to undo.",
    });
  }

  const { data, error } = await params.invokeRpc("undo_statement_import", {
    p_import_id: params.importId,
    p_workspace_id: params.workspaceId,
  });

  if (error) {
    throw toBackendError(error, "TRANSACTION_WRITE_FAILED");
  }

  if (!isRecord(data) || !isRecord(data.import)) {
    throw new BackendError({
      code: "TRANSACTION_WRITE_FAILED",
      message: "Statement undo returned an incomplete server response.",
    });
  }

  return {
    deletedCount: Number(data.deleted_count ?? 0),
    importRecord: data.import as unknown as StatementImportContract,
    preservedLinkedCount: Number(data.preserved_linked_count ?? 0),
  };
}

export type ReconciliationLedgerCandidate = {
  account_id: string;
  amount: number;
  base_amount?: number;
  base_currency_code?: string;
  currency_code?: string;
  deleted_at?: string | null;
  id: string;
  lifecycle?: string | null;
  note: string;
  source?: string | null;
  transaction_date: string;
  type: TransactionType;
};

export type AccountReconciliationSummary = {
  accountId: string;
  ledgerTotalExpenditure: number;
  ledgerTotalRevenue: number;
  matchedCount: number;
  matchedStatementRows: StatementImportRowContract[];
  outsidePeriodExcludedCount: number;
  periodEnd: string;
  periodStart: string;
  skippedStatementRows: StatementImportRowContract[];
  statementTotalCredit: number;
  statementTotalDebit: number;
  unmatchedLedgerTransactions: ReconciliationLedgerCandidate[];
  unmatchedStatementRows: StatementImportRowContract[];
};

export function buildAccountReconciliationSummary(params: {
  accountId: string;
  ledgerTransactions: readonly ReconciliationLedgerCandidate[];
  periodEnd?: string;
  periodStart?: string;
  reconciliationLinks?: readonly Pick<
    ReconciliationLinkContract,
    "account_id" | "import_row_id" | "link_status" | "transaction_id"
  >[];
  statementRows: readonly StatementImportRowContract[];
}): AccountReconciliationSummary {
  const accountStatementRows = params.statementRows.filter(
    (row) => row.account_id === params.accountId,
  );

  const sortedDates = accountStatementRows
    .map((r) => r.transaction_date.slice(0, 10))
    .filter(isValidIsoDate)
    .sort();

  const periodStart = params.periodStart ?? sortedDates[0] ?? "";
  const periodEnd =
    params.periodEnd ?? sortedDates[sortedDates.length - 1] ?? "";

  const activeLinks = (params.reconciliationLinks ?? []).filter(
    (link) =>
      link.account_id === params.accountId && link.link_status !== "unlinked",
  );
  const linkedRowIds = new Set(activeLinks.map((link) => link.import_row_id));
  const linkedTxIds = new Set(activeLinks.map((link) => link.transaction_id));

  const matchedStatementRows: StatementImportRowContract[] = [];
  const unmatchedStatementRows: StatementImportRowContract[] = [];
  const skippedStatementRows: StatementImportRowContract[] = [];

  for (const row of accountStatementRows) {
    if (row.review_decision === "skipped") {
      skippedStatementRows.push(row);
      continue;
    }

    const linkedTxId =
      row.committed_transaction_id ??
      (row.match_status === "matched" ||
      (row.match_status === "probable_match" &&
        row.review_decision === "approved")
        ? row.matched_transaction_id
        : null);

    if (linkedRowIds.has(row.id) || linkedTxId) {
      if (linkedTxId) linkedTxIds.add(linkedTxId);
      matchedStatementRows.push(row);
    } else {
      unmatchedStatementRows.push(row);
    }
  }

  const activeAccountLedger = params.ledgerTransactions.filter(
    (tx) =>
      tx.account_id === params.accountId &&
      (tx.deleted_at ?? null) === null &&
      tx.lifecycle !== "deleted",
  );

  const inPeriodLedger: ReconciliationLedgerCandidate[] = [];
  let outsidePeriodExcludedCount = 0;

  for (const tx of activeAccountLedger) {
    const txDate = tx.transaction_date.slice(0, 10);
    if (
      periodStart &&
      periodEnd &&
      (txDate < periodStart || txDate > periodEnd)
    ) {
      outsidePeriodExcludedCount += 1;
      continue;
    }
    inPeriodLedger.push(tx);
  }

  const unmatchedLedgerTransactions = inPeriodLedger.filter(
    (tx) => !linkedTxIds.has(tx.id),
  );

  const nonSkippedStatementRows = accountStatementRows.filter(
    (r) => r.review_decision !== "skipped",
  );

  return {
    accountId: params.accountId,
    ledgerTotalExpenditure: sumAmountsExact(
      inPeriodLedger
        .filter((tx) => tx.type === "Expenditure")
        .map((tx) => tx.amount),
    ),
    ledgerTotalRevenue: sumAmountsExact(
      inPeriodLedger
        .filter((tx) => tx.type === "Revenue")
        .map((tx) => tx.amount),
    ),
    matchedCount: matchedStatementRows.length,
    matchedStatementRows,
    outsidePeriodExcludedCount,
    periodEnd,
    periodStart,
    skippedStatementRows,
    statementTotalCredit: sumAmountsExact(
      nonSkippedStatementRows
        .filter((r) => r.type === "Revenue")
        .map((r) => r.amount),
    ),
    statementTotalDebit: sumAmountsExact(
      nonSkippedStatementRows
        .filter((r) => r.type === "Expenditure")
        .map((r) => r.amount),
    ),
    unmatchedLedgerTransactions,
    unmatchedStatementRows,
  };
}

export type TransferCandidateEntry = {
  accountId: string;
  amount: number;
  amountMinor?: number;
  currencyCode: string;
  id: string;
  narration: string;
  source?: string | null;
  transactionDate: string;
  type: TransactionType;
};

export type TransferHintPair = {
  amount: number;
  amountMinor: number;
  confidence: number;
  currencyCode: string;
  daysApart: number;
  id: string;
  inflowEntry: TransferCandidateEntry;
  outflowEntry: TransferCandidateEntry;
  reason: string;
  reviewOnly: true;
};

function hasTransferKeyword(text: string): boolean {
  const lower = text.toLowerCase();
  return TRANSFER_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Detects candidate internal transfers across two different owned accounts
 * with equal amount, same currency, opposite direction, and dates within ±2 days.
 * Strictly `reviewOnly: true` so spend/income totals stay uncorrupted.
 */
export function detectTransferHints(
  entries: readonly TransferCandidateEntry[],
  options: { currencyScale?: number; maxDaysDelta?: number } = {},
): TransferHintPair[] {
  const scale = options.currencyScale ?? 2;
  const maxDaysDelta = options.maxDaysDelta ?? TRANSFER_HINT_MAX_DAYS;

  const normalized = entries
    .map((entry) => {
      const amountMinor =
        entry.amountMinor ?? toMinorUnits(entry.amount, scale);
      return {
        ...entry,
        amountMinor,
        currencyCode: entry.currencyCode.toUpperCase(),
        transactionDate: entry.transactionDate.slice(0, 10),
      };
    })
    .filter((entry) => entry.amountMinor > 0 && isValidIsoDate(entry.transactionDate));

  const outflows = normalized.filter((e) => e.type === "Expenditure");
  const inflows = normalized.filter((e) => e.type === "Revenue");

  type ScoredPair = {
    daysApart: number;
    inflow: (typeof inflows)[number];
    keywordScore: number;
    outflow: (typeof outflows)[number];
  };

  const candidates: ScoredPair[] = [];
  for (const outflow of outflows) {
    for (const inflow of inflows) {
      if (outflow.accountId === inflow.accountId) continue;
      if (outflow.currencyCode !== inflow.currencyCode) continue;
      if (outflow.amountMinor !== inflow.amountMinor) continue;
      const daysApart = daysBetweenIsoDates(
        outflow.transactionDate,
        inflow.transactionDate,
      );
      if (daysApart > maxDaysDelta) continue;

      const keywordScore =
        (hasTransferKeyword(outflow.narration) ? 1 : 0) +
        (hasTransferKeyword(inflow.narration) ? 1 : 0);
      candidates.push({ daysApart, inflow, keywordScore, outflow });
    }
  }

  candidates.sort((a, b) => {
    if (a.daysApart !== b.daysApart) return a.daysApart - b.daysApart;
    if (b.keywordScore !== a.keywordScore) return b.keywordScore - a.keywordScore;
    return `${a.outflow.id}:${a.inflow.id}`.localeCompare(
      `${b.outflow.id}:${b.inflow.id}`,
    );
  });

  const usedIds = new Set<string>();
  const hints: TransferHintPair[] = [];

  for (const pair of candidates) {
    if (usedIds.has(pair.outflow.id) || usedIds.has(pair.inflow.id)) continue;
    usedIds.add(pair.outflow.id);
    usedIds.add(pair.inflow.id);

    const confidence = Number(
      Math.min(
        0.99,
        0.7 + (maxDaysDelta - pair.daysApart) * 0.08 + pair.keywordScore * 0.06,
      ).toFixed(2),
    );
    hints.push({
      amount: pair.outflow.amount,
      amountMinor: pair.outflow.amountMinor,
      confidence,
      currencyCode: pair.outflow.currencyCode,
      daysApart: pair.daysApart,
      id: `xfer:${pair.outflow.id}:${pair.inflow.id}`,
      inflowEntry: pair.inflow,
      outflowEntry: pair.outflow,
      reason:
        pair.daysApart === 0
          ? "Same-day equal-amount outflow and inflow across two owned accounts."
          : `Equal-amount outflow and inflow across two owned accounts within ${pair.daysApart} day${pair.daysApart === 1 ? "" : "s"}.`,
      reviewOnly: true,
    });
  }

  return hints;
}
