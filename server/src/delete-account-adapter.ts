import { createClient } from "@supabase/supabase-js";

import {
  handleDeleteAccountRequest,
  type DeleteAccountDependencies,
  type DeleteAccountRequest,
  type DeleteAccountResult,
} from "../../supabase/functions/delete-account/handler.ts";
import {
  listBucketPrefixPaths,
  RECEIPT_BUCKET,
  removeBucketPaths,
  STATEMENT_BUCKET,
  type StorageAdminClient,
} from "./storage.ts";

export type DeleteAccountQueryResult = {
  data: { storage_path: string | null }[] | null;
  error: unknown;
};

export type DeleteAccountAdminClient = StorageAdminClient & {
  auth: {
    admin: {
      deleteUser: (userId: string) => Promise<{ error: unknown }>;
    };
    getUser: (token: string) => Promise<{
      data: { user: { email?: string | null; id: string } | null };
      error: unknown;
    }>;
  };
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => Promise<DeleteAccountQueryResult>;
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
};

export type DeleteAccountRunnerConfig =
  | {
      admin: DeleteAccountAdminClient;
      verifyPassword: (
        email: string,
        password: string,
        userId: string,
      ) => Promise<boolean>;
    }
  | {
      supabaseAnonKey: string;
      supabaseServiceRoleKey: string;
      supabaseUrl: string;
    };

function isInjectedConfig(
  config: DeleteAccountRunnerConfig,
): config is {
  admin: DeleteAccountAdminClient;
  verifyPassword: (
    email: string,
    password: string,
    userId: string,
  ) => Promise<boolean>;
} {
  return "admin" in config;
}

function createSupabasePasswordVerifier(
  supabaseUrl: string,
  anonKey: string,
): DeleteAccountDependencies["verifyPassword"] {
  return async (email, password, expectedUserId) => {
    const authVerifier = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await authVerifier.auth.signInWithPassword({
      email,
      password,
    });
    if (error) {
      const message = error.message.toLowerCase();
      const code = String(error.code ?? "").toLowerCase();
      if (
        code.includes("invalid_credentials") ||
        message.includes("invalid login credentials") ||
        error.status === 400
      ) {
        return false;
      }
      throw error;
    }
    return data.user?.id === expectedUserId;
  };
}

/**
 * Creates a Node runner for `POST /account/delete` that reuses the pure
 * `handleDeleteAccountRequest` security handler while clearing user files from
 * both `"transaction-receipts"` and `"statement-imports"` before DB purge.
 */
export function createDeleteAccountRunner(
  config: DeleteAccountRunnerConfig,
): (request: DeleteAccountRequest) => Promise<DeleteAccountResult> {
  const admin: DeleteAccountAdminClient = isInjectedConfig(config)
    ? config.admin
    : (createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      }) as unknown as DeleteAccountAdminClient);

  const verifyPassword: DeleteAccountDependencies["verifyPassword"] =
    isInjectedConfig(config)
      ? config.verifyPassword
      : createSupabasePasswordVerifier(
          config.supabaseUrl,
          config.supabaseAnonKey || config.supabaseServiceRoleKey,
        );

  return async (request) => {
    const receiptBucketPaths = new Set<string>();
    const statementBucketPaths = new Set<string>();

    const deps: DeleteAccountDependencies = {
      async authenticateJwt(token) {
        const { data, error } = await admin.auth.getUser(token);
        if (error || !data.user) return null;
        return {
          email: data.user.email ?? null,
          id: data.user.id,
        };
      },

      async deleteAuthUser(userId) {
        const { error } = await admin.auth.admin.deleteUser(userId);
        if (error) throw error;
      },

      async listUserStoragePaths(userId) {
        const [
          attachmentsResult,
          draftReceiptsResult,
          statementImportsResult,
          receiptPrefixPaths,
          statementPrefixPaths,
        ] = await Promise.all([
          admin
            .from("transaction_attachments")
            .select("storage_path")
            .eq("owner_user_id", userId),
          admin
            .from("draft_receipts")
            .select("storage_path")
            .eq("owner_user_id", userId),
          admin
            .from("statement_imports")
            .select("storage_path")
            .eq("user_id", userId),
          listBucketPrefixPaths(admin, RECEIPT_BUCKET, userId),
          listBucketPrefixPaths(admin, STATEMENT_BUCKET, userId),
        ]);

        if (attachmentsResult.error) throw attachmentsResult.error;
        if (draftReceiptsResult.error) throw draftReceiptsResult.error;
        if (statementImportsResult.error) throw statementImportsResult.error;

        for (const path of receiptPrefixPaths) {
          if (path) receiptBucketPaths.add(path);
        }
        for (const row of attachmentsResult.data ?? []) {
          if (typeof row.storage_path === "string" && row.storage_path) {
            receiptBucketPaths.add(row.storage_path);
          }
        }
        for (const row of draftReceiptsResult.data ?? []) {
          if (typeof row.storage_path === "string" && row.storage_path) {
            receiptBucketPaths.add(row.storage_path);
          }
        }

        for (const path of statementPrefixPaths) {
          if (path) statementBucketPaths.add(path);
        }
        for (const row of statementImportsResult.data ?? []) {
          if (typeof row.storage_path === "string" && row.storage_path) {
            statementBucketPaths.add(row.storage_path);
          }
        }

        return [...new Set([...receiptBucketPaths, ...statementBucketPaths])];
      },

      async purgeUserDatabase(userId) {
        const { data, error } = await admin.rpc("purge_user_account_data", {
          p_user_id: userId,
        });
        if (error) throw error;
        return (data ?? {}) as Record<string, unknown>;
      },

      async removeStoragePaths(paths) {
        const receiptTargets = paths.filter((path) => receiptBucketPaths.has(path));
        const statementTargets = paths.filter((path) =>
          statementBucketPaths.has(path),
        );

        if (receiptTargets.length > 0) {
          await removeBucketPaths(admin, RECEIPT_BUCKET, receiptTargets);
        }
        if (statementTargets.length > 0) {
          await removeBucketPaths(admin, STATEMENT_BUCKET, statementTargets);
        }
      },

      verifyPassword,
    };

    return handleDeleteAccountRequest(request, deps);
  };
}
