// eslint-disable-next-line import/no-unresolved
import { createClient } from "npm:@supabase/supabase-js@2.99.1";

import { apiFailure } from "../../../src/contracts/backend.ts";
import { handleDeleteAccountRequest } from "./handler.ts";

const RECEIPT_BUCKET = "transaction-receipts";
const STORAGE_BATCH_SIZE = 100;
const CORS_HEADERS = {
  "access-control-allow-headers":
    "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-origin": "*",
};
const JSON_HEADERS = {
  ...CORS_HEADERS,
  "content-type": "application/json",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    headers: JSON_HEADERS,
    status,
  });
}

async function listBucketPrefixPaths(
  admin: ReturnType<typeof createClient>,
  prefix: string,
): Promise<string[]> {
  const discovered: string[] = [];
  const queue = [prefix];

  while (queue.length > 0) {
    const current = queue.shift()!;
    let offset = 0;

    while (true) {
      const { data, error } = await admin.storage
        .from(RECEIPT_BUCKET)
        .list(current, { limit: 1000, offset });
      if (error) throw error;
      if (!data || data.length === 0) break;

      for (const item of data) {
        const fullPath = `${current}/${item.name}`;
        if (item.id === null) {
          queue.push(fullPath);
        } else {
          discovered.push(fullPath);
        }
      }

      if (data.length < 1000) break;
      offset += data.length;
    }
  }

  return discovered;
}

Deno.serve(async (request) => {
  const requestId = crypto.randomUUID();
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS, status: 204 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? serviceRoleKey;

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse(
      500,
      apiFailure(
        {
          code: "INTERNAL_ERROR",
          message: "Account deletion service is not configured.",
          retryable: false,
        },
        requestId,
      ),
    );
  }

  let body: unknown = {};
  if (request.method === "POST") {
    try {
      const raw = await request.text();
      body = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      return jsonResponse(
        400,
        apiFailure(
          {
            code: "VALIDATION_FAILED",
            message: "Invalid JSON request body.",
            retryable: false,
          },
          requestId,
        ),
      );
    }
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const result = await handleDeleteAccountRequest(
    {
      authorization: request.headers.get("authorization"),
      body,
      method: request.method,
      requestId,
    },
    {
      async authenticateJwt(token) {
        const { data, error } = await admin.auth.getUser(token);
        if (error || !data.user) return null;
        return {
          email: data.user.email ?? null,
          id: data.user.id,
        };
      },
      async verifyPassword(email, password, expectedUserId) {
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
      },
      async listUserStoragePaths(userId) {
        const [attachmentsResult, draftReceiptsResult, prefixPaths] =
          await Promise.all([
            admin
              .from("transaction_attachments")
              .select("storage_path")
              .eq("owner_user_id", userId),
            admin
              .from("draft_receipts")
              .select("storage_path")
              .eq("owner_user_id", userId),
            listBucketPrefixPaths(admin, userId),
          ]);

        if (attachmentsResult.error) throw attachmentsResult.error;
        if (draftReceiptsResult.error) throw draftReceiptsResult.error;

        const paths = new Set<string>(prefixPaths);
        for (const row of attachmentsResult.data ?? []) {
          if (typeof row.storage_path === "string" && row.storage_path) {
            paths.add(row.storage_path);
          }
        }
        for (const row of draftReceiptsResult.data ?? []) {
          if (typeof row.storage_path === "string" && row.storage_path) {
            paths.add(row.storage_path);
          }
        }
        return [...paths];
      },
      async removeStoragePaths(paths) {
        for (let index = 0; index < paths.length; index += STORAGE_BATCH_SIZE) {
          const batch = paths.slice(index, index + STORAGE_BATCH_SIZE);
          const { error } = await admin.storage
            .from(RECEIPT_BUCKET)
            .remove(batch);
          if (error) throw error;
        }
      },
      async purgeUserDatabase(userId) {
        const { data, error } = await admin.rpc("purge_user_account_data", {
          p_user_id: userId,
        });
        if (error) throw error;
        return (data ?? {}) as Record<string, unknown>;
      },
      async deleteAuthUser(userId) {
        const { error } = await admin.auth.admin.deleteUser(userId);
        if (error) throw error;
      },
    },
  );

  return jsonResponse(result.status, result.body);
});
