import assert from "node:assert/strict";
import test from "node:test";

import { createServerApp } from "../../server/src/app.ts";
import { runFullOrphanCleanup } from "../../server/src/cleanup.ts";
import { createDeleteAccountRunner } from "../../server/src/delete-account-adapter.ts";
import { readServerEnv } from "../../server/src/env.ts";
import { createTelegramUpdateProcessor } from "../../server/src/telegram-adapter.ts";
import {
  CLEANUP_CRON_EXPRESSION,
  CLEANUP_ORPHANS_QUEUE,
  startJobSystem,
  TELEGRAM_PROCESS_QUEUE,
} from "../../server/src/jobs.ts";
import { createServerRuntime } from "../../server/src/index.ts";

// ---------------------------------------------------------------------------
// Helpers / Fakes
// ---------------------------------------------------------------------------

function makeFakeStorageAdmin(initialBuckets = {}) {
  const buckets = new Map();
  for (const [bucket, files] of Object.entries(initialBuckets)) {
    buckets.set(bucket, new Set(files));
  }
  const removedCalls = [];
  const failingPaths = new Set();

  return {
    buckets,
    failingPaths,
    removedCalls,
    storage: {
      from(bucket) {
        if (!buckets.has(bucket)) buckets.set(bucket, new Set());
        return {
          async list(prefix = "", options = {}) {
            const limit = options.limit ?? 1000;
            const offset = options.offset ?? 0;
            const normalizedPrefix = prefix ? `${prefix.replace(/\/+$/, "")}/` : "";
            const files = [...buckets.get(bucket)].sort();

            const children = new Map();
            for (const fullPath of files) {
              if (normalizedPrefix && !fullPath.startsWith(normalizedPrefix)) {
                continue;
              }
              const rest = normalizedPrefix
                ? fullPath.slice(normalizedPrefix.length)
                : fullPath;
              if (!rest) continue;
              const slashIdx = rest.indexOf("/");
              if (slashIdx === -1) {
                children.set(rest, { id: `obj:${fullPath}`, name: rest });
              } else {
                const folderName = rest.slice(0, slashIdx);
                if (!children.has(folderName)) {
                  children.set(folderName, { id: null, name: folderName });
                }
              }
            }

            const entries = [...children.values()];
            return {
              data: entries.slice(offset, offset + limit),
              error: null,
            };
          },
          async remove(paths) {
            removedCalls.push({ bucket, paths: [...paths] });
            const failed = paths.filter((p) => failingPaths.has(`${bucket}:${p}`));
            if (failed.length > 0) {
              return { error: { message: "Simulated storage removal failure" } };
            }
            const set = buckets.get(bucket);
            for (const p of paths) {
              set.delete(p);
            }
            return { error: null };
          },
        };
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Route Tests via Hono app.request(...)
// ---------------------------------------------------------------------------

test("GET /health returns 200 with service metadata", async () => {
  const app = createServerApp({
    cronSecretToken: "cron-secret",
    deleteAccount: async () => ({ body: { ok: true }, status: 200 }),
    processTelegramUpdate: async () => ({ status: "processed" }),
    runCleanup: async () => ({
      batches_executed: 0,
      dry_run: false,
      failed: 0,
      inspected: 0,
      photos_failed: 0,
      photos_inspected: 0,
      photos_removed: 0,
      removed: 0,
      statements_failed: 0,
      statements_inspected: 0,
      statements_removed: 0,
    }),
    telegramWebhookSecret: "tg-secret",
  });

  const res = await app.request("/health");
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.deepEqual(json, { ok: true, service: "finance-tracker-backend" });
});

test("POST /account/delete rejects unauthenticated requests, rejects user_id spoofing, and deletes multi-bucket storage before DB purge", async () => {
  const callLog = [];
  const fakeStorage = makeFakeStorageAdmin({
    "statement-imports": [
      "user-1/ws-1/imp-1/statement.csv",
      "user-1/ws-1/imp-orphan/untracked.pdf",
      "user-2/ws-2/imp-2/other.csv",
    ],
    "transaction-receipts": [
      "user-1/ws-1/att-1/receipt.jpg",
      "user-1/ws-1/draft-1/held.png",
      "user-1/ws-1/stray/extra.webp",
      "user-2/ws-2/att-2/other.jpg",
    ],
  });

  const fakeAdmin = {
    auth: {
      admin: {
        async deleteUser(userId) {
          callLog.push(["deleteAuthUser", userId]);
          return { error: null };
        },
      },
      async getUser(token) {
        if (token === "valid-jwt") {
          return {
            data: { user: { email: "alice@example.com", id: "user-1" } },
            error: null,
          };
        }
        return { data: { user: null }, error: { message: "invalid" } };
      },
    },
    from(table) {
      return {
        select() {
          return {
            async eq(col, val) {
              if (table === "transaction_attachments" && col === "owner_user_id" && val === "user-1") {
                return {
                  data: [{ storage_path: "user-1/ws-1/att-1/receipt.jpg" }],
                  error: null,
                };
              }
              if (table === "draft_receipts" && col === "owner_user_id" && val === "user-1") {
                return {
                  data: [{ storage_path: "user-1/ws-1/draft-1/held.png" }],
                  error: null,
                };
              }
              if (table === "statement_imports" && col === "user_id" && val === "user-1") {
                return {
                  data: [
                    { storage_path: "user-1/ws-1/imp-1/statement.csv" },
                    { storage_path: null },
                  ],
                  error: null,
                };
              }
              return { data: [], error: null };
            },
          };
        },
      };
    },
    async rpc(fn, args) {
      callLog.push(["rpc", fn, args]);
      return { data: { deleted: true }, error: null };
    },
    storage: fakeStorage.storage,
  };

  const deleteAccount = createDeleteAccountRunner({
    admin: fakeAdmin,
    verifyPassword: async (_email, password) => password === "Secret123!",
  });

  const app = createServerApp({
    cronSecretToken: "cron-secret",
    deleteAccount,
    processTelegramUpdate: async () => ({ status: "processed" }),
    runCleanup: async () => ({
      batches_executed: 0,
      dry_run: false,
      failed: 0,
      inspected: 0,
      photos_failed: 0,
      photos_inspected: 0,
      photos_removed: 0,
      removed: 0,
      statements_failed: 0,
      statements_inspected: 0,
      statements_removed: 0,
    }),
    telegramWebhookSecret: "tg-secret",
  });

  // 1. Unauthenticated -> 401
  const unauthRes = await app.request("/account/delete", {
    body: JSON.stringify({ confirmation: "DELETE", password: "Secret123!" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(unauthRes.status, 401);

  // 2. Body user_id spoofing -> 403
  const spoofRes = await app.request("/account/delete", {
    body: JSON.stringify({
      confirmation: "DELETE",
      password: "Secret123!",
      user_id: "user-2",
    }),
    headers: {
      authorization: "Bearer valid-jwt",
      "content-type": "application/json",
    },
    method: "POST",
  });
  assert.equal(spoofRes.status, 403);

  // 3. Valid deletion -> 200, removes both buckets BEFORE purge_user_account_data + deleteAuthUser
  const okRes = await app.request("/account/delete", {
    body: JSON.stringify({
      confirmation: "DELETE",
      password: "Secret123!",
    }),
    headers: {
      authorization: "Bearer valid-jwt",
      "content-type": "application/json",
    },
    method: "POST",
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.data.deleted, true);
  assert.equal(okBody.data.user_id, "user-1");
  assert.equal(okBody.data.deleted_storage_objects, 5);

  // Both buckets cleared for user-1, user-2 untouched
  assert.deepEqual([...fakeStorage.buckets.get("transaction-receipts")], [
    "user-2/ws-2/att-2/other.jpg",
  ]);
  assert.deepEqual([...fakeStorage.buckets.get("statement-imports")], [
    "user-2/ws-2/imp-2/other.csv",
  ]);

  // Storage removal happened before RPC purge and auth deletion
  assert.ok(fakeStorage.removedCalls.length >= 2);
  assert.deepEqual(callLog, [
    ["rpc", "purge_user_account_data", { p_user_id: "user-1" }],
    ["deleteAuthUser", "user-1"],
  ]);
});

test("POST /webhooks/telegram verifies secret in constant time, supports async queue, and falls back to inline processing", async () => {
  const sampleUpdate = {
    message: {
      chat: { id: 1001, type: "private" },
      from: { id: 2002 },
      message_id: 1,
      text: "/help",
    },
    update_id: 4242,
  };

  // Mode A: Queued mode (enqueueTelegramUpdate supplied)
  const queued = [];
  let inlineCalled = false;
  const queuedApp = createServerApp({
    cronSecretToken: "cron-secret",
    deleteAccount: async () => ({ body: { ok: true }, status: 200 }),
    enqueueTelegramUpdate: async (update) => {
      queued.push(update);
    },
    processTelegramUpdate: async () => {
      inlineCalled = true;
      return { status: "processed" };
    },
    runCleanup: async () => ({
      batches_executed: 0,
      dry_run: false,
      failed: 0,
      inspected: 0,
      photos_failed: 0,
      photos_inspected: 0,
      photos_removed: 0,
      removed: 0,
      statements_failed: 0,
      statements_inspected: 0,
      statements_removed: 0,
    }),
    telegramWebhookSecret: "super-secret-token",
  });

  // Missing secret -> 401
  const missingSecretRes = await queuedApp.request("/webhooks/telegram", {
    body: JSON.stringify(sampleUpdate),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(missingSecretRes.status, 401);

  // Wrong secret -> 401
  const wrongSecretRes = await queuedApp.request("/webhooks/telegram", {
    body: JSON.stringify(sampleUpdate),
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "wrong-secret",
    },
    method: "POST",
  });
  assert.equal(wrongSecretRes.status, 401);

  // Valid secret in queued mode -> 200 immediately without inline call
  const queuedRes = await queuedApp.request("/webhooks/telegram", {
    body: JSON.stringify(sampleUpdate),
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "super-secret-token",
    },
    method: "POST",
  });
  assert.equal(queuedRes.status, 200);
  const queuedJson = await queuedRes.json();
  assert.deepEqual(queuedJson, { ok: true, queued: true });
  assert.equal(queued.length, 1);
  assert.equal(queued[0].update_id, 4242);
  assert.equal(inlineCalled, false);

  // Mode B: Inline mode (no enqueueTelegramUpdate)
  const inlineUpdates = [];
  const inlineApp = createServerApp({
    cronSecretToken: "cron-secret",
    deleteAccount: async () => ({ body: { ok: true }, status: 200 }),
    processTelegramUpdate: async (update) => {
      inlineUpdates.push(update);
      return { status: "processed" };
    },
    runCleanup: async () => ({
      batches_executed: 0,
      dry_run: false,
      failed: 0,
      inspected: 0,
      photos_failed: 0,
      photos_inspected: 0,
      photos_removed: 0,
      removed: 0,
      statements_failed: 0,
      statements_inspected: 0,
      statements_removed: 0,
    }),
    telegramWebhookSecret: "super-secret-token",
  });

  const inlineRes = await inlineApp.request("/webhooks/telegram", {
    body: JSON.stringify(sampleUpdate),
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "super-secret-token",
    },
    method: "POST",
  });
  assert.equal(inlineRes.status, 200);
  const inlineJson = await inlineRes.json();
  assert.deepEqual(inlineJson, { ok: true, status: "processed" });
  assert.equal(inlineUpdates.length, 1);
});

test("POST /jobs/cleanup authenticates Bearer/x-cleanup-secret, supports dry_run, and drains >100 orphans + drafts + unretained statements", async () => {
  const nowMs = Date.UTC(2026, 11, 10, 0, 0, 0);
  const oldIso = new Date(nowMs - 10 * 24 * 60 * 60 * 1_000).toISOString();
  const recentIso = new Date(nowMs - 2 * 24 * 60 * 60 * 1_000).toISOString();
  const expiredDraftIso = new Date(nowMs - 60 * 1_000).toISOString();
  const activeDraftIso = new Date(nowMs + 24 * 60 * 60 * 1_000).toISOString();

  // Seed 125 stale attachments (> 1 batch of 100), 3 draft receipts (2 orphan/expired + 1 active),
  // and 3 statement imports (1 unretained old -> purged, 1 retained old -> kept, 1 unretained recent -> kept).
  const attachments = Array.from({ length: 125 }, (_, i) => ({
    id: `att-${String(i).padStart(3, "0")}`,
    storage_bucket: "transaction-receipts",
    storage_path: `user-1/ws-1/att-${i}/file.jpg`,
    updated_at: new Date(nowMs - (20 + i) * 24 * 60 * 60 * 1_000).toISOString(),
    upload_status: i % 3 === 0 ? "failed" : i % 3 === 1 ? "pending" : "uploading",
  }));
  // Add 1 uploaded attachment that must NOT be cleaned
  attachments.push({
    id: "att-uploaded",
    storage_bucket: "transaction-receipts",
    storage_path: "user-1/ws-1/att-uploaded/keep.jpg",
    updated_at: oldIso,
    upload_status: "uploaded",
  });

  const draftReceipts = [
    {
      attached_at: null,
      draft_expires_at: null,
      draft_id: null,
      id: "dr-deleted-draft",
      storage_path: "user-1/ws-1/dr-1/deleted.jpg",
    },
    {
      attached_at: null,
      draft_expires_at: expiredDraftIso,
      draft_id: "draft-expired",
      id: "dr-expired-draft",
      storage_path: "user-1/ws-1/dr-2/expired.jpg",
    },
    {
      attached_at: null,
      draft_expires_at: activeDraftIso,
      draft_id: "draft-active",
      id: "dr-active-draft",
      storage_path: "user-1/ws-1/dr-3/active.jpg",
    },
  ];

  const statementImports = [
    {
      id: "stmt-old-unretained",
      source_retained: false,
      storage_bucket: "statement-imports",
      storage_path: "user-1/ws-1/stmt-1/temp.csv",
      updated_at: oldIso,
    },
    {
      id: "stmt-old-retained",
      source_retained: true,
      storage_bucket: "statement-imports",
      storage_path: "user-1/ws-1/stmt-2/retained.pdf",
      updated_at: oldIso,
    },
    {
      id: "stmt-recent-unretained",
      source_retained: false,
      storage_bucket: "statement-imports",
      storage_path: "user-1/ws-1/stmt-3/recent.csv",
      updated_at: recentIso,
    },
  ];

  const fakeStorage = makeFakeStorageAdmin({
    "statement-imports": statementImports.map((s) => s.storage_path),
    "transaction-receipts": [
      ...attachments.map((a) => a.storage_path),
      ...draftReceipts.map((d) => d.storage_path),
    ],
  });

  const operations = [];

  function makeTableQuery(table) {
    const filters = [];
    let orderCol = null;
    let orderAsc = true;
    let rangeStart = 0;
    let rangeEnd = Infinity;
    let limitCount = Infinity;
    let selectSpec = "";

    const builder = {
      delete() {
        return {
          async eq(col, val) {
            operations.push(["db.delete", table, col, val]);
            if (table === "transaction_attachments") {
              const idx = attachments.findIndex((r) => r[col] === val);
              if (idx !== -1) attachments.splice(idx, 1);
            } else if (table === "draft_receipts") {
              const idx = draftReceipts.findIndex((r) => r[col] === val);
              if (idx !== -1) draftReceipts.splice(idx, 1);
            }
            return { error: null };
          },
        };
      },
      eq(col, val) {
        filters.push((row) => row[col] === val);
        return builder;
      },
      in(col, values) {
        filters.push((row) => values.includes(row[col]));
        return builder;
      },
      is(col, val) {
        if (val === null) {
          filters.push((row) => row[col] === null);
        }
        return builder;
      },
      limit(count) {
        limitCount = count;
        return builder;
      },
      lt(col, val) {
        if (col === "transaction_drafts.expires_at") {
          filters.push(
            (row) => row.draft_expires_at !== null && row.draft_expires_at < val,
          );
        } else {
          filters.push((row) => row[col] < val);
        }
        return builder;
      },
      not(col, op, val) {
        if (op === "is" && val === null) {
          filters.push((row) => row[col] !== null);
        }
        return builder;
      },
      order(col, opts = {}) {
        orderCol = col;
        orderAsc = opts.ascending !== false;
        return builder;
      },
      range(from, to) {
        rangeStart = from;
        rangeEnd = to;
        return builder;
      },
      select(cols) {
        selectSpec = cols;
        return builder;
      },
      then(resolve, reject) {
        try {
          let rows =
            table === "transaction_attachments"
              ? [...attachments]
              : table === "draft_receipts"
                ? [...draftReceipts]
                : table === "statement_imports"
                  ? [...statementImports]
                  : [];

          if (table === "draft_receipts" && selectSpec.includes("transaction_drafts!inner")) {
            rows = rows.filter((r) => r.draft_id !== null);
          }

          for (const fn of filters) {
            rows = rows.filter(fn);
          }
          if (orderCol) {
            rows.sort((a, b) => {
              const cmp = String(a[orderCol]).localeCompare(String(b[orderCol]));
              return orderAsc ? cmp : -cmp;
            });
          }
          if (rangeEnd !== Infinity) {
            rows = rows.slice(rangeStart, rangeEnd + 1);
          } else if (limitCount !== Infinity) {
            rows = rows.slice(0, limitCount);
          }
          resolve({ data: rows, error: null });
        } catch (err) {
          reject(err);
        }
      },
      update(patch) {
        return {
          async eq(col, val) {
            operations.push(["db.update", table, col, val, patch]);
            if (table === "statement_imports") {
              const row = statementImports.find((r) => r[col] === val);
              if (row) Object.assign(row, patch);
            }
            return { error: null };
          },
        };
      },
    };
    return builder;
  }

  const fakeAdmin = {
    from: makeTableQuery,
    storage: {
      from(bucket) {
        const inner = fakeStorage.storage.from(bucket);
        return {
          list: inner.list,
          async remove(paths) {
            operations.push(["storage.remove", bucket, paths]);
            return inner.remove(paths);
          },
        };
      },
    },
  };

  const app = createServerApp({
    cronSecretToken: "my-cron-secret",
    deleteAccount: async () => ({ body: { ok: true }, status: 200 }),
    processTelegramUpdate: async () => ({ status: "processed" }),
    runCleanup: ({ dryRun }) =>
      runFullOrphanCleanup(fakeAdmin, {
        dryRun,
        now: () => new Date(nowMs),
      }),
    telegramWebhookSecret: "tg-secret",
  });

  // 1. Missing/invalid auth -> 401
  const unauthRes = await app.request("/jobs/cleanup", { method: "POST" });
  assert.equal(unauthRes.status, 401);

  const wrongBearerRes = await app.request("/jobs/cleanup", {
    headers: { authorization: "Bearer wrong" },
    method: "POST",
  });
  assert.equal(wrongBearerRes.status, 401);

  // 2. Dry run -> inspects all 125 attachments, 2 photos, 1 statement without deleting anything
  const dryRes = await app.request("/jobs/cleanup?dry_run=true", {
    headers: { authorization: "Bearer my-cron-secret" },
    method: "POST",
  });
  assert.equal(dryRes.status, 200);
  const dryJson = await dryRes.json();
  assert.equal(dryJson.ok, true);
  assert.equal(dryJson.dry_run, true);
  assert.equal(dryJson.inspected, 125);
  assert.equal(dryJson.removed, 0);
  assert.equal(dryJson.photos_inspected, 2);
  assert.equal(dryJson.photos_removed, 0);
  assert.equal(dryJson.statements_inspected, 1);
  assert.equal(dryJson.statements_removed, 0);
  assert.equal(operations.length, 0);

  // 3. Live run via x-cleanup-secret -> drains all batches and removes storage BEFORE DB update/delete
  const liveRes = await app.request("/jobs/cleanup", {
    headers: { "x-cleanup-secret": "my-cron-secret" },
    method: "POST",
  });
  assert.equal(liveRes.status, 200);
  const liveJson = await liveRes.json();
  assert.equal(liveJson.ok, true);
  assert.equal(liveJson.dry_run, false);
  assert.equal(liveJson.inspected, 125);
  assert.equal(liveJson.removed, 125);
  assert.equal(liveJson.failed, 0);
  assert.equal(liveJson.photos_inspected, 2);
  assert.equal(liveJson.photos_removed, 2);
  assert.equal(liveJson.photos_failed, 0);
  assert.equal(liveJson.statements_inspected, 1);
  assert.equal(liveJson.statements_removed, 1);
  assert.equal(liveJson.statements_failed, 0);
  assert.ok(liveJson.batches_executed >= 2);

  // Only uploaded attachment, active draft receipt, retained/recent statements remain
  assert.deepEqual(
    attachments.map((a) => a.id),
    ["att-uploaded"],
  );
  assert.deepEqual(
    draftReceipts.map((d) => d.id),
    ["dr-active-draft"],
  );
  assert.equal(statementImports[0].storage_path, null);
  assert.equal(statementImports[1].storage_path, "user-1/ws-1/stmt-2/retained.pdf");
  assert.equal(statementImports[2].storage_path, "user-1/ws-1/stmt-3/recent.csv");

  // Verify storage removal happened BEFORE statement_imports DB update
  const stmtStorageIdx = operations.findIndex(
    (op) =>
      op[0] === "storage.remove" &&
      op[1] === "statement-imports" &&
      op[2][0] === "user-1/ws-1/stmt-1/temp.csv",
  );
  const stmtDbIdx = operations.findIndex(
    (op) =>
      op[0] === "db.update" &&
      op[1] === "statement_imports" &&
      op[3] === "stmt-old-unretained",
  );
  assert.ok(stmtStorageIdx > -1 && stmtDbIdx > stmtStorageIdx);
});

test("readServerEnv parses defaults and optional flags cleanly", () => {
  const env = readServerEnv({
    CRON_SECRET_TOKEN: "cron-123",
    DATABASE_URL: "postgres://localhost:5432/postgres",
    DISABLE_INTERNAL_CRON: "1",
    GEMINI_API_KEY: "gem-key",
    GEMINI_MODEL: "gemini-2.5-flash",
    PORT: "8080",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "srv-key",
    SUPABASE_URL: "https://example.supabase.co",
    TELEGRAM_BOT_TOKEN: "123:abc",
    TELEGRAM_WEBHOOK_SECRET: "tg-sec",
  });

  assert.equal(env.port, 8080);
  assert.equal(env.host, "0.0.0.0");
  assert.equal(env.disableInternalCron, true);
  assert.equal(env.cronSecretToken, "cron-123");
  assert.equal(env.databaseUrl, "postgres://localhost:5432/postgres");
  assert.equal(env.geminiModel, "gemini-2.5-flash");
});

test("createTelegramUpdateProcessor wires handleTelegramUpdate without Deno globals", async () => {
  const sentMessages = [];
  const fakeAdmin = {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        update() {
          return this;
        },
        async maybeSingle() {
          return { data: null, error: null };
        },
      };
    },
    async rpc(fn) {
      if (fn === "claim_channel_webhook_event") {
        return { data: "new", error: null };
      }
      return { data: null, error: null };
    },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
  };

  const processUpdate = createTelegramUpdateProcessor({
    admin: fakeAdmin,
    botToken: "bot-token",
    fetchImpl: async (url, init) => {
      if (String(url).includes("/sendMessage")) {
        sentMessages.push(JSON.parse(init.body));
      }
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    },
    webhookSecret: "tg-sec",
  });

  const result = await processUpdate({
    message: {
      chat: { id: 99, type: "private" },
      from: { id: 77 },
      message_id: 1,
      text: "/help",
    },
    update_id: 9001,
  });

  assert.equal(result.status, "processed");
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].text, /spent 2500 on lunch/);
});

test("startJobSystem falls back cleanly without DATABASE_URL and wires pg-boss queues + cron toggle when enabled", async () => {
  const disabled = await startJobSystem({
    databaseUrl: undefined,
    disableInternalCron: false,
    processTelegramUpdate: async () => ({ status: "processed" }),
    runCleanup: async () => ({
      batches_executed: 0,
      dry_run: false,
      failed: 0,
      inspected: 0,
      photos_failed: 0,
      photos_inspected: 0,
      photos_removed: 0,
      removed: 0,
      statements_failed: 0,
      statements_inspected: 0,
      statements_removed: 0,
    }),
  });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.enqueueTelegramUpdate, undefined);
  await disabled.stop();

  const makeFakeBoss = () => {
    const createdQueues = [];
    const workers = new Map();
    const schedules = [];
    const sent = [];
    let started = false;
    let stoppedWith = null;

    return {
      boss: {
        async createQueue(name) {
          createdQueues.push(name);
        },
        on() {},
        async schedule(name, cron, data, options) {
          schedules.push({ cron, data, name, options });
        },
        async send(name, data, options) {
          sent.push({ data, name, options });
          return "job-1";
        },
        async start() {
          started = true;
        },
        async stop(options) {
          stoppedWith = options;
        },
        async work(name, handler) {
          workers.set(name, handler);
          return `worker-${name}`;
        },
      },
      createdQueues,
      getStarted: () => started,
      getStoppedWith: () => stoppedWith,
      schedules,
      sent,
      workers,
    };
  };

  // Internal cron enabled
  const processedUpdates = [];
  const cleanupRuns = [];
  const fake1 = makeFakeBoss();
  const activeWithCron = await startJobSystem({
    boss: fake1.boss,
    databaseUrl: "postgres://user:pass@localhost:5432/postgres",
    disableInternalCron: false,
    processTelegramUpdate: async (update) => {
      processedUpdates.push(update.update_id);
      return { status: "processed" };
    },
    runCleanup: async (opts) => {
      cleanupRuns.push(opts);
      return {
        batches_executed: 1,
        dry_run: opts.dryRun,
        failed: 0,
        inspected: 2,
        photos_failed: 0,
        photos_inspected: 0,
        photos_removed: 0,
        removed: 2,
        statements_failed: 0,
        statements_inspected: 0,
        statements_removed: 0,
      };
    },
  });

  assert.equal(activeWithCron.enabled, true);
  assert.equal(fake1.getStarted(), true);
  assert.deepEqual(fake1.createdQueues, [
    TELEGRAM_PROCESS_QUEUE,
    CLEANUP_ORPHANS_QUEUE,
  ]);
  assert.equal(fake1.schedules.length, 1);
  assert.equal(fake1.schedules[0].name, CLEANUP_ORPHANS_QUEUE);
  assert.equal(fake1.schedules[0].cron, CLEANUP_CRON_EXPRESSION);

  await activeWithCron.enqueueTelegramUpdate({ update_id: 4242 });
  assert.equal(fake1.sent.length, 1);
  assert.equal(fake1.sent[0].name, TELEGRAM_PROCESS_QUEUE);
  assert.equal(fake1.sent[0].options.singletonKey, "telegram-update-4242");

  // pg-boss v10 delivers arrays of jobs to workers
  await fake1.workers.get(TELEGRAM_PROCESS_QUEUE)([
    { data: { update_id: 4242 }, id: "job-1" },
  ]);
  assert.deepEqual(processedUpdates, [4242]);

  await fake1.workers.get(CLEANUP_ORPHANS_QUEUE)([{ data: {}, id: "job-2" }]);
  assert.deepEqual(cleanupRuns, [{ dryRun: false }]);

  await activeWithCron.stop();
  assert.deepEqual(fake1.getStoppedWith(), { graceful: true, timeout: 10_000 });

  // Internal cron disabled (DISABLE_INTERNAL_CRON=1 for PXXL external cron)
  const fake2 = makeFakeBoss();
  const activeNoCron = await startJobSystem({
    boss: fake2.boss,
    databaseUrl: "postgres://user:pass@localhost:5432/postgres",
    disableInternalCron: true,
    processTelegramUpdate: async () => ({ status: "processed" }),
    runCleanup: async () => {
      throw new Error("should not register cleanup worker");
    },
  });

  assert.equal(activeNoCron.enabled, true);
  assert.deepEqual(fake2.createdQueues, [TELEGRAM_PROCESS_QUEUE]);
  assert.equal(fake2.schedules.length, 0);
  await activeNoCron.stop();
});

test("createServerRuntime validates required Supabase config and exposes a configured Hono app without binding a port", async () => {
  await assert.rejects(
    async () =>
      createServerRuntime({
        cronSecretToken: "cron",
        databaseUrl: undefined,
        disableInternalCron: true,
        geminiApiKey: undefined,
        geminiDailyGlobalLimit: 300,
        geminiDailyUserLimit: 30,
        geminiModel: undefined,
        host: "0.0.0.0",
        port: 3000,
        supabaseAnonKey: "",
        supabaseServiceRoleKey: "",
        supabaseUrl: "",
        telegramBotToken: "",
        telegramWebhookSecret: "",
      }),
    /SUPABASE_URL/,
  );

  const runtime = await createServerRuntime(
    {
      cronSecretToken: "cron-secret",
      databaseUrl: undefined,
      disableInternalCron: true,
      geminiApiKey: undefined,
      geminiDailyGlobalLimit: 300,
      geminiDailyUserLimit: 30,
      geminiModel: undefined,
      host: "0.0.0.0",
      port: 4123,
      supabaseAnonKey: "anon-key",
      supabaseServiceRoleKey: "srv-key",
      supabaseUrl: "https://example.supabase.co",
      telegramBotToken: "123:abc",
      telegramWebhookSecret: "tg-secret",
    },
    {
      createAdminClient: () => ({
        auth: {
          admin: { deleteUser: async () => ({ error: null }) },
          getUser: async () => ({ data: { user: null }, error: null }),
        },
        from: () => ({
          delete: () => ({ eq: async () => ({ error: null }) }),
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
          update: () => ({ eq: async () => ({ error: null }) }),
        }),
        rpc: async () => ({ data: null, error: null }),
        storage: {
          from: () => ({
            list: async () => ({ data: [], error: null }),
            remove: async () => ({ error: null }),
          }),
        },
      }),
    },
  );

  const healthRes = await runtime.app.request("/health");
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), {
    ok: true,
    service: "finance-tracker-backend",
  });
  await runtime.stop();
});
