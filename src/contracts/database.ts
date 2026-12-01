import type {
  BankStatementTemplateContract,
  BotConnectionContract,
  BotProvider,
  CategoryRuleContract,
  CurrencyContract,
  FinancialAccountContract,
  GoalContributionRecord,
  GoalContributionResult,
  GoalRecord,
  ProfileContract,
  ReconciliationLinkContract,
  StatementImportContract,
  StatementImportRowContract,
  TransactionAttachmentContract,
  TransactionDraftContract,
  TransactionDraftInsert,
  TransactionDraftUpdate,
  TransactionInsert,
  TransactionRecord,
  TransactionSource,
  TransactionType,
  WorkspaceCategoryContract,
  WorkspaceContract,
  WorkspaceMemberContract,
} from "@/contracts/backend";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type TransactionDatabaseInsert = TransactionInsert & {
  id?: string;
  idempotency_key?: string | null;
  lifecycle?: TransactionRecord["lifecycle"];
  source?: TransactionSource;
  revision?: number;
  deleted_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

type GoalDatabaseInsert = Pick<
  GoalRecord,
  "user_id" | "workspace_id" | "title" | "target_amount"
> & {
  id?: string;
  goal_type?: GoalRecord["goal_type"];
  saved_amount?: number;
  currency_code?: string;
  target_date?: string | null;
  notes?: string | null;
  icon_name?: string;
  color?: string;
  status?: GoalRecord["status"];
  completed_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

type ProfileDatabaseInsert = Omit<
  ProfileContract,
  "created_at" | "updated_at"
> & {
  created_at?: string;
  updated_at?: string;
};

type WorkspaceDatabaseInsert = Omit<
  WorkspaceContract,
  "id" | "created_at" | "updated_at"
> & {
  id?: string;
  created_at?: string;
  updated_at?: string;
};

type FinancialAccountDatabaseInsert = Omit<
  FinancialAccountContract,
  "id" | "created_at" | "updated_at"
> & {
  id?: string;
  created_at?: string;
  updated_at?: string;
};

type WorkspaceCategoryDatabaseInsert = Omit<
  WorkspaceCategoryContract,
  "id" | "created_at" | "updated_at"
> & {
  id?: string;
  created_at?: string;
  updated_at?: string;
};

type TransactionMutationRow = {
  id: string;
  user_id: string;
  idempotency_key: string;
  operation: "create" | "update" | "delete";
  request_payload: Json;
  transaction_id: string | null;
  result_snapshot: Json | null;
  created_at: string;
};

type TransactionAttachmentDatabaseInsert = Omit<
  TransactionAttachmentContract,
  | "created_at"
  | "updated_at"
  | "uploaded_at"
  | "processing_status"
> & {
  created_at?: string;
  updated_at?: string;
  uploaded_at?: string | null;
  processing_status?: TransactionAttachmentContract["processing_status"];
};

export type Database = {
  public: {
    Tables: {
      transactions: {
        Row: Required<TransactionRecord>;
        Insert: TransactionDatabaseInsert;
        Update: Partial<TransactionDatabaseInsert>;
        Relationships: [];
      };
      goals: {
        Row: GoalRecord;
        Insert: GoalDatabaseInsert;
        Update: Partial<GoalDatabaseInsert>;
        Relationships: [];
      };
      // Read-only for clients: contributions are inserted exclusively via
      // the contribute_to_goal RPC.
      goal_contributions: {
        Row: GoalContributionRecord;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      profiles: {
        Row: ProfileContract;
        Insert: ProfileDatabaseInsert;
        Update: Partial<Omit<ProfileDatabaseInsert, "id">>;
        Relationships: [];
      };
      workspaces: {
        Row: WorkspaceContract;
        Insert: WorkspaceDatabaseInsert;
        Update: Partial<Omit<WorkspaceDatabaseInsert, "owner_user_id">>;
        Relationships: [];
      };
      workspace_members: {
        Row: WorkspaceMemberContract;
        Insert: WorkspaceMemberContract;
        Update: Partial<Pick<WorkspaceMemberContract, "role">>;
        Relationships: [];
      };
      financial_accounts: {
        Row: FinancialAccountContract;
        Insert: FinancialAccountDatabaseInsert;
        Update: Partial<FinancialAccountDatabaseInsert>;
        Relationships: [];
      };
      workspace_categories: {
        Row: WorkspaceCategoryContract;
        Insert: WorkspaceCategoryDatabaseInsert;
        Update: Partial<WorkspaceCategoryDatabaseInsert>;
        Relationships: [];
      };
      currencies: {
        Row: CurrencyContract;
        Insert: CurrencyContract;
        Update: Partial<Omit<CurrencyContract, "code">>;
        Relationships: [];
      };
      country_currency_defaults: {
        Row: { country_code: string; currency_code: string };
        Insert: { country_code: string; currency_code: string };
        Update: { currency_code?: string };
        Relationships: [];
      };
      transaction_mutations: {
        Row: TransactionMutationRow;
        Insert: Omit<TransactionMutationRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<TransactionMutationRow>;
        Relationships: [];
      };
      transaction_attachments: {
        Row: TransactionAttachmentContract;
        Insert: TransactionAttachmentDatabaseInsert;
        Update: Partial<TransactionAttachmentDatabaseInsert>;
        Relationships: [];
      };
      transaction_drafts: {
        Row: TransactionDraftContract;
        Insert: TransactionDraftInsert;
        Update: TransactionDraftUpdate;
        Relationships: [];
      };
      // Read-only for clients: connections are created by the webhook and
      // revoked through revoke_channel_connection.
      channel_connections: {
        Row: BotConnectionContract;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      bank_statement_templates: {
        Row: BankStatementTemplateContract;
        Insert: Omit<
          BankStatementTemplateContract,
          "id" | "created_at" | "updated_at"
        > & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            BankStatementTemplateContract,
            "id" | "user_id" | "workspace_id" | "created_at" | "updated_at"
          >
        >;
        Relationships: [];
      };
      statement_imports: {
        Row: StatementImportContract;
        Insert: Omit<
          StatementImportContract,
          "id" | "created_at" | "updated_at" | "committed_at" | "undone_at"
        > & {
          id?: string;
          committed_at?: string | null;
          undone_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            StatementImportContract,
            | "id"
            | "user_id"
            | "workspace_id"
            | "account_id"
            | "file_hash"
            | "created_at"
            | "updated_at"
          >
        >;
        Relationships: [];
      };
      statement_import_rows: {
        Row: StatementImportRowContract;
        Insert: Omit<
          StatementImportRowContract,
          "id" | "created_at" | "updated_at"
        > & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            StatementImportRowContract,
            | "id"
            | "import_id"
            | "user_id"
            | "workspace_id"
            | "account_id"
            | "fingerprint"
            | "created_at"
            | "updated_at"
          >
        >;
        Relationships: [];
      };
      category_rules: {
        Row: CategoryRuleContract;
        Insert: Omit<
          CategoryRuleContract,
          "id" | "created_at" | "updated_at"
        > & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            CategoryRuleContract,
            "id" | "user_id" | "workspace_id" | "created_at" | "updated_at"
          >
        >;
        Relationships: [];
      };
      reconciliation_links: {
        Row: ReconciliationLinkContract;
        Insert: Omit<
          ReconciliationLinkContract,
          "id" | "created_at" | "updated_at"
        > & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            ReconciliationLinkContract,
            | "id"
            | "user_id"
            | "workspace_id"
            | "account_id"
            | "import_id"
            | "import_row_id"
            | "transaction_id"
            | "created_at"
            | "updated_at"
          >
        >;
        Relationships: [];
      };
      // Read-only for clients: written exclusively by commit_statement_import RPC.
      statement_import_commits: {
        Row: {
          id: string;
          import_id: string;
          workspace_id: string;
          user_id: string;
          idempotency_key: string;
          payload_digest: string;
          created_count: number;
          linked_count: number;
          skipped_count: number;
          result_snapshot: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      handle_goal_write: {
        Args: Record<PropertyKey, never>;
        Returns: unknown;
      };
      handle_row_updated_at: {
        Args: Record<PropertyKey, never>;
        Returns: unknown;
      };
      handle_transaction_write: {
        Args: Record<PropertyKey, never>;
        Returns: unknown;
      };
      contribute_to_goal: {
        Args: {
          p_goal_id: string;
          p_amount: number;
          p_idempotency_key: string;
          p_workspace_id?: string | null;
        };
        Returns: GoalContributionResult;
      };
      confirm_transaction_draft: {
        Args: {
          p_draft_id: string;
          p_account_id: string;
          p_type: TransactionRecord["type"];
          p_amount: number;
          p_note: string;
          p_category_id: string;
          p_transaction_date: string;
          p_currency_code: string;
          p_base_currency_code: string;
          p_exchange_rate?: number;
          p_workspace_id?: string | null;
        };
        Returns: {
          draft: TransactionDraftContract;
          transaction: TransactionRecord;
        };
      };
      mutate_transaction: {
        Args: {
          p_operation: "create" | "update" | "delete";
          p_idempotency_key: string;
          p_transaction_id?: string | null;
          p_expected_revision?: number | null;
          p_type?: TransactionRecord["type"] | null;
          p_amount?: number | null;
          p_note?: string | null;
          p_category_id?: string | null;
          p_transaction_date?: string | null;
          p_source?: TransactionSource;
          p_workspace_id?: string | null;
          p_account_id?: string | null;
          p_currency_code?: string | null;
          p_base_currency_code?: string | null;
          p_exchange_rate?: number | null;
        };
        Returns: TransactionRecord[];
      };
      is_workspace_member: {
        Args: { p_workspace_id: string };
        Returns: boolean;
      };
      is_workspace_owner: {
        Args: { p_workspace_id: string };
        Returns: boolean;
      };
      set_personal_workspace_currency: {
        Args: { p_workspace_id: string; p_currency_code: string };
        Returns: WorkspaceContract[];
      };
      create_financial_account: {
        Args: {
          p_workspace_id: string;
          p_name: string;
          p_account_type?: FinancialAccountContract["account_type"];
          p_currency_code?: string | null;
          p_opening_balance?: number;
          p_set_default?: boolean;
        };
        Returns: FinancialAccountContract[];
      };
      update_financial_account: {
        Args: {
          p_account_id: string;
          p_name?: string | null;
          p_account_type?: FinancialAccountContract["account_type"] | null;
          p_opening_balance?: number | null;
          p_set_default?: boolean | null;
        };
        Returns: FinancialAccountContract[];
      };
      archive_financial_account: {
        Args: { p_account_id: string };
        Returns: FinancialAccountContract[];
      };
      upsert_workspace_category: {
        Args: {
          p_workspace_id: string;
          p_category_id: string;
          p_type: TransactionType;
          p_label: string;
          p_icon_name?: string;
          p_signal_color?: string;
          p_is_archived?: boolean;
        };
        Returns: WorkspaceCategoryContract[];
      };
      restore_transaction: {
        Args: { p_transaction_id: string; p_idempotency_key: string };
        Returns: TransactionRecord[];
      };
      delete_transaction_attachment_record: {
        Args: { p_attachment_id: string };
        Returns: undefined;
      };
      create_channel_link_code: {
        Args: { p_provider?: BotProvider };
        Returns: { link_code: string; link_expires_at: string }[];
      };
      revoke_channel_connection: {
        Args: { p_connection_id: string };
        Returns: BotConnectionContract[];
      };
      commit_statement_import: {
        Args: {
          p_import_id: string;
          p_workspace_id: string;
          p_idempotency_key: string;
          p_exchange_rate?: number;
        };
        Returns: Json;
      };
      undo_statement_import: {
        Args: {
          p_import_id: string;
          p_workspace_id?: string | null;
        };
        Returns: Json;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
