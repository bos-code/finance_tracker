/**
 * Canonical Finance Tracker backend contracts.
 *
 * Database-facing records use snake_case because the current mobile client
 * talks directly to Supabase/PostgREST. Edge Functions must translate their
 * responses into ApiResult rather than exposing provider-specific errors.
 */

export const TRANSACTION_LIFECYCLE_STATES = [
  "draft",
  "pending_confirmation",
  "confirmed",
  "needs_review",
  "reversed",
  "deleted",
] as const;

export const TRANSACTION_SOURCES = [
  "mobile_app",
  "telegram",
  "whatsapp",
  "web_dashboard",
  "import",
  "statement_import",
  "system",
] as const;

export const SYNC_STATES = [
  "local_only",
  "queued",
  "syncing",
  "synced",
  "failed",
  "conflict",
] as const;

export const CURRENCY_DETECTION_SOURCES = [
  "device_region",
  "manual",
  "migration",
  "system_default",
] as const;

export const BACKEND_ERROR_CODES = [
  "VALIDATION_FAILED",
  "AUTHENTICATION_REQUIRED",
  "PERMISSION_DENIED",
  "RESOURCE_NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "NETWORK_UNAVAILABLE",
  "BACKEND_NOT_READY",
  "TRANSACTION_READ_FAILED",
  "TRANSACTION_WRITE_FAILED",
  "DRAFT_READ_FAILED",
  "DRAFT_WRITE_FAILED",
  "GOAL_READ_FAILED",
  "GOAL_WRITE_FAILED",
  "ATTACHMENT_READ_FAILED",
  "ATTACHMENT_UPLOAD_FAILED",
  "ATTACHMENT_DELETE_FAILED",
  "INTERNAL_ERROR",
] as const;

export type TransactionLifecycle =
  (typeof TRANSACTION_LIFECYCLE_STATES)[number];
export type TransactionSource = (typeof TRANSACTION_SOURCES)[number];

const TRANSACTION_SOURCE_SET = new Set<string>(TRANSACTION_SOURCES);
const TRANSACTION_LIFECYCLE_SET = new Set<string>(TRANSACTION_LIFECYCLE_STATES);

export function isTransactionSource(
  source: unknown,
): source is TransactionSource {
  return typeof source === "string" && TRANSACTION_SOURCE_SET.has(source);
}

/** Normalizes cached or persisted transaction sources using canonical contract values. */
export function normalizeTransactionSource(
  source: unknown,
): TransactionSource {
  return isTransactionSource(source) ? source : "mobile_app";
}

export function isTransactionLifecycle(
  lifecycle: unknown,
): lifecycle is TransactionLifecycle {
  return (
    typeof lifecycle === "string" && TRANSACTION_LIFECYCLE_SET.has(lifecycle)
  );
}

/** Normalizes cached transaction lifecycle states using canonical contract values. */
export function normalizeTransactionLifecycle(
  lifecycle: unknown,
): TransactionLifecycle {
  return isTransactionLifecycle(lifecycle) ? lifecycle : "confirmed";
}

export const TRANSACTION_SOURCE_LABELS: Record<TransactionSource, string> = {
  mobile_app: "Manual",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  web_dashboard: "Web",
  import: "Import",
  statement_import: "Statement import",
  system: "System",
};

/** Maps persisted transaction and draft sources to user-facing labels. */
export function formatTransactionSourceLabel(source?: string | null): string {
  if (!source || !isTransactionSource(source)) {
    return TRANSACTION_SOURCE_LABELS.mobile_app;
  }
  return TRANSACTION_SOURCE_LABELS[source];
}
export type SyncState = (typeof SYNC_STATES)[number];
export type BackendErrorCode = (typeof BACKEND_ERROR_CODES)[number];

export type ISODateString = string;
export type ISODateTimeString = string;
export type CurrencyCode = string;
export type EntityId = string;

export type TransactionType = "Expenditure" | "Revenue";

/** Transaction row after the additive Stage 3 workspace/currency migration. */
export type TransactionRecord = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  account_id: EntityId;
  type: TransactionType;
  amount: number;
  note: string;
  category_id: string;
  transaction_date: ISODateString;
  currency_code: CurrencyCode;
  base_currency_code: CurrencyCode;
  base_amount: number;
  exchange_rate: number;
  idempotency_key: string | null;
  lifecycle: TransactionLifecycle;
  source: TransactionSource;
  revision: number;
  deleted_at: ISODateTimeString | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type TransactionInsert = Pick<
  TransactionRecord,
  | "user_id"
  | "workspace_id"
  | "account_id"
  | "type"
  | "amount"
  | "note"
  | "category_id"
  | "transaction_date"
  | "currency_code"
  | "base_currency_code"
  | "exchange_rate"
>;

export type TransactionUpdate = Partial<
  Omit<
    TransactionInsert,
    "user_id" | "workspace_id" | "base_currency_code"
  >
>;

export type TransactionView = TransactionRecord & {
  sync_state: SyncState;
  sync_error_code?: BackendErrorCode;
};

export type GoalType = "saving" | "item";
export type GoalStatus = "active" | "completed";

export type GoalRecord = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  title: string;
  goal_type: GoalType;
  target_amount: number;
  saved_amount: number;
  currency_code: CurrencyCode;
  target_date: ISODateString | null;
  notes: string | null;
  icon_name: string;
  color: string;
  status: GoalStatus;
  completed_at: ISODateTimeString | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type GoalInsert = Omit<
  GoalRecord,
  "id" | "created_at" | "updated_at" | "completed_at"
> & {
  completed_at?: ISODateTimeString | null;
};

export type GoalUpdate = Partial<
  Omit<
    GoalRecord,
    "id" | "user_id" | "workspace_id" | "created_at" | "updated_at"
  >
>;

export type GoalContributionRecord = {
  id: EntityId;
  goal_id: EntityId;
  workspace_id: EntityId;
  user_id: EntityId;
  idempotency_key: string;
  amount: number;
  created_at: ISODateTimeString;
};

export type GoalContributionResult = {
  goal: GoalRecord;
  contribution: GoalContributionRecord;
};

export type ProfileContract = {
  id: EntityId;
  full_name: string | null;
  country_code: string | null;
  locale: string | null;
  timezone: string | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type UserContract = ProfileContract & { email: string };

export type CurrencyDetectionSource =
  (typeof CURRENCY_DETECTION_SOURCES)[number];

export type WorkspaceType = "personal" | "business";

export type WorkspaceContract = {
  id: EntityId;
  owner_user_id: EntityId;
  name: string;
  workspace_type: WorkspaceType;
  default_currency: CurrencyCode;
  currency_detection_source: CurrencyDetectionSource;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type WorkspaceMemberRole = "owner" | "member";

export type WorkspaceMemberContract = {
  workspace_id: EntityId;
  user_id: EntityId;
  role: WorkspaceMemberRole;
  joined_at: ISODateTimeString;
};

export type FinancialAccountType =
  | "cash"
  | "bank"
  | "savings"
  | "mobile_money"
  | "card"
  | "custom";

export type FinancialAccountContract = {
  id: EntityId;
  workspace_id: EntityId;
  owner_user_id: EntityId;
  name: string;
  account_type: FinancialAccountType;
  currency_code: CurrencyCode;
  opening_balance: number;
  is_default: boolean;
  is_archived: boolean;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type CategoryContract = {
  id: EntityId;
  workspace_id: EntityId | null;
  owner_user_id: EntityId | null;
  transaction_type: TransactionType;
  key: string;
  label: string;
  icon_name: string;
  signal_color: string;
  is_system: boolean;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type WorkspaceCategoryContract = {
  id: EntityId;
  workspace_id: EntityId;
  category_id: string;
  type: TransactionType;
  label: string;
  icon_name: string;
  signal_color: string;
  is_archived: boolean;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type CurrencyContract = {
  code: CurrencyCode;
  numeric_code: string;
  name: string;
  minor_unit: number;
  symbol: string;
};

export type AttachmentProcessingStatus =
  | "uploaded"
  | "extracting_text"
  | "processed"
  | "failed"
  | "needs_review";

export type AttachmentUploadStatus =
  | "pending"
  | "uploading"
  | "uploaded"
  | "failed";

export type ReceiptMimeType =
  | "application/pdf"
  | "image/jpeg"
  | "image/png"
  | "image/webp";

export type TransactionAttachmentContract = {
  id: EntityId;
  owner_user_id: EntityId;
  workspace_id: EntityId;
  transaction_id: EntityId;
  storage_bucket: "transaction-receipts";
  storage_path: string;
  original_filename: string;
  mime_type: ReceiptMimeType;
  file_size_bytes: number;
  file_hash: string;
  upload_source: TransactionSource;
  provider_media_id: string | null;
  page_count: number | null;
  upload_status: AttachmentUploadStatus;
  upload_attempts: number;
  last_upload_error: string | null;
  processing_status: AttachmentProcessingStatus | null;
  uploaded_at: ISODateTimeString | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type DraftFieldValue = string | number | boolean | null;

export type FieldConfidence = {
  value: DraftFieldValue;
  confidence: number;
  reason: string | null;
};

export type TransactionDraftLifecycle = Extract<
  TransactionLifecycle,
  "draft" | "pending_confirmation" | "needs_review" | "confirmed"
>;

export type TransactionDraftFields = Record<string, FieldConfidence>;

export type TransactionDraftContract = {
  id: EntityId;
  owner_user_id: EntityId;
  workspace_id: EntityId;
  source: TransactionSource;
  source_message_id: string | null;
  original_text: string;
  lifecycle: TransactionDraftLifecycle;
  extracted_fields: TransactionDraftFields;
  missing_fields: string[];
  parser_version: string;
  overall_confidence: number;
  expires_at: ISODateTimeString;
  confirmed_transaction_id: EntityId | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type TransactionDraftInsert = Omit<
  TransactionDraftContract,
  | "id"
  | "created_at"
  | "updated_at"
  | "confirmed_transaction_id"
> & {
  id?: EntityId;
  confirmed_transaction_id?: EntityId | null;
  created_at?: ISODateTimeString;
  updated_at?: ISODateTimeString;
};

export type TransactionDraftUpdate = Partial<
  Pick<
    TransactionDraftContract,
    | "lifecycle"
    | "extracted_fields"
    | "missing_fields"
    | "overall_confidence"
    | "expires_at"
    | "confirmed_transaction_id"
  >
>;

export type BotProvider = "telegram" | "whatsapp";

export type BotConnectionContract = {
  id: EntityId;
  owner_user_id: EntityId;
  workspace_id: EntityId;
  provider: BotProvider;
  provider_user_id: string;
  provider_chat_id: string;
  status: "active" | "revoked";
  /** False when the user sent /ai off: their messages never go to the AI provider. */
  ai_assist_enabled: boolean;
  linked_at: ISODateTimeString;
  revoked_at: ISODateTimeString | null;
};

export type AIUsageContract = {
  id: EntityId;
  owner_user_id: EntityId;
  feature: "transaction_parser" | "assistant_help";
  provider: "gemini";
  model: string;
  input_tokens: number;
  output_tokens: number;
  /** Null until a price table is configured; token counts are authoritative. */
  estimated_cost_usd: number | null;
  outcome: "pending" | "success" | "failure" | "fallback";
  created_at: ISODateTimeString;
};

export type ApiFieldError = {
  field: string;
  code: string;
  message: string;
};

export type ApiMeta = {
  request_id: string;
  timestamp: ISODateTimeString;
};

export type ApiErrorPayload = {
  code: BackendErrorCode;
  message: string;
  retryable: boolean;
  field_errors?: ApiFieldError[];
};

export type ApiSuccess<T> = {
  ok: true;
  data: T;
  meta: ApiMeta;
};

export type ApiFailure = {
  ok: false;
  error: ApiErrorPayload;
  meta: ApiMeta;
};

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

export function apiSuccess<T>(
  data: T,
  requestId: string,
  timestamp = new Date().toISOString(),
): ApiSuccess<T> {
  return {
    data,
    meta: { request_id: requestId, timestamp },
    ok: true,
  };
}

export function apiFailure(
  error: ApiErrorPayload,
  requestId: string,
  timestamp = new Date().toISOString(),
): ApiFailure {
  return {
    error,
    meta: { request_id: requestId, timestamp },
    ok: false,
  };
}

export type StatementFileFormat = "csv" | "xlsx" | "pdf";

export type StatementMimeType =
  | "text/csv"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "application/pdf";

export type StatementImportStatus =
  | "uploaded"
  | "parsing"
  | "parsed"
  | "ready_for_review"
  | "committed"
  | "partially_committed"
  | "failed"
  | "unsupported"
  | "undone";

export type StatementBalanceCheckStatus =
  | "verified"
  | "incomplete"
  | "failed";

export type StatementOrder = "ascending" | "descending" | "unknown";

export type StatementRowMatchStatus =
  | "matched"
  | "probable_match"
  | "new"
  | "conflict";

export type StatementRowReviewDecision = "pending" | "approved" | "skipped";

export type StatementColumnMapping = {
  date?: string | number;
  valueDate?: string | number;
  description?: string | number;
  debit?: string | number;
  credit?: string | number;
  amount?: string | number;
  direction?: string | number;
  balance?: string | number;
};

export type BankStatementTemplateContract = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  account_id: EntityId | null;
  bank_name: string;
  template_name: string;
  file_format: StatementFileFormat;
  column_mapping: StatementColumnMapping;
  date_format: "DMY" | "MDY" | "YMD" | null;
  delimiter: string | null;
  sheet_name: string | null;
  header_row_index: number | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type StatementImportContract = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  account_id: EntityId;
  template_id: EntityId | null;
  file_name: string;
  mime_type: StatementMimeType;
  file_size_bytes: number;
  file_hash: string;
  storage_bucket: "statement-imports";
  storage_path: string | null;
  source_retained: boolean;
  status: StatementImportStatus;
  failure_reason: string | null;
  balance_check_status: StatementBalanceCheckStatus;
  balance_check_details: Record<string, unknown>;
  statement_order: StatementOrder;
  currency_code: CurrencyCode;
  total_rows: number;
  matched_count: number;
  probable_count: number;
  new_count: number;
  conflict_count: number;
  committed_at: ISODateTimeString | null;
  undone_at: ISODateTimeString | null;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type StatementImportRowContract = {
  id: EntityId;
  import_id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  account_id: EntityId;
  row_index: number;
  transaction_date: ISODateString;
  value_date: ISODateString | null;
  type: TransactionType;
  amount: number;
  amount_minor: number;
  currency_code: CurrencyCode;
  balance: number | null;
  balance_minor: number | null;
  raw_description: string;
  narration: string;
  normalized_merchant: string;
  category_id: string;
  category_source: "user_rule" | "learned" | "keyword" | "fallback";
  fingerprint: string;
  occurrence_index: number;
  match_status: StatementRowMatchStatus;
  matched_transaction_id: EntityId | null;
  match_confidence: number;
  review_decision: StatementRowReviewDecision;
  committed_transaction_id: EntityId | null;
  balance_verified: boolean;
  validation_flags: string[];
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type CategoryRuleMatchType = "contains" | "starts_with" | "exact";

export type CategoryRuleContract = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  pattern: string;
  match_type: CategoryRuleMatchType;
  transaction_type: TransactionType | null;
  category_id: string;
  priority: number;
  is_active: boolean;
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};

export type ReconciliationLinkContract = {
  id: EntityId;
  user_id: EntityId;
  workspace_id: EntityId;
  account_id: EntityId;
  import_id: EntityId;
  import_row_id: EntityId;
  transaction_id: EntityId;
  fingerprint: string;
  link_status: "matched" | "imported" | "unlinked";
  created_at: ISODateTimeString;
  updated_at: ISODateTimeString;
};
