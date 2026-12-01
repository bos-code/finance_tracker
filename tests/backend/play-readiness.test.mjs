import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import {
  deleteAccountWithReauth,
  isUserScopedStorageKey,
} from "../../src/features/auth/account-deletion.ts";
import { handleDeleteAccountRequest } from "../../supabase/functions/delete-account/handler.ts";

const ROOT = new URL("../../", import.meta.url);

async function readRepoFile(relativePath) {
  return readFile(new URL(relativePath, ROOT), "utf8");
}

async function fileExists(relativePath) {
  try {
    await access(new URL(relativePath, ROOT));
    return true;
  } catch {
    return false;
  }
}

test("profile screen hides unimplemented WhatsApp, photo picker, and fake notification stubs", async () => {
  const profileSource = await readRepoFile("src/screens/profile/profile-screen.tsx");

  assert.doesNotMatch(profileSource, /whatsapp/i);
  assert.doesNotMatch(
    profileSource,
    /image-picker|ImagePicker|pickPhoto|choosePhoto|Profile photo|Upload photo/i,
  );
  assert.doesNotMatch(
    profileSource,
    /Notifications \(Preview\)|NotificationRow|NotificationPreferences|weeklySummary|Transaction confirmations|Failure alerts|Goal reminders/i,
  );

  assert.match(profileSource, /Delete account/);
  assert.match(profileSource, /Privacy Policy/i);
  assert.match(profileSource, /Account deletion/i);
  assert.match(profileSource, /wipeLocalUserData/);
  assert.match(profileSource, /supabaseDeleteAccount/);
});

test("app.json and Android manifest contain zero forbidden SMS, notification listener, or overlay permissions", async () => {
  const appJson = await readRepoFile("app.json");
  const forbidden = [
    /READ_SMS/,
    /RECEIVE_SMS/,
    /BIND_NOTIFICATION_LISTENER_SERVICE/,
    /SYSTEM_ALERT_WINDOW/,
    /sms_capture/,
    /notification_capture/,
  ];

  for (const pattern of forbidden) {
    assert.doesNotMatch(appJson, pattern);
  }

  if (await fileExists("android/app/src/main/AndroidManifest.xml")) {
    const manifest = await readRepoFile("android/app/src/main/AndroidManifest.xml");
    for (const pattern of forbidden) {
      assert.doesNotMatch(manifest, pattern);
    }
  }
});

test("legal and Play Data Safety documentation files exist with required disclosures", async () => {
  const privacyPolicy = await readRepoFile("docs/legal/PRIVACY_POLICY.md");
  const accountDeletion = await readRepoFile("docs/legal/ACCOUNT_DELETION.md");
  const playDataSafety = await readRepoFile("docs/deployment/PLAY_DATA_SAFETY.md");

  assert.match(privacyPolicy, /Supabase/i);
  assert.match(privacyPolicy, /transaction-receipts/);
  assert.match(privacyPolicy, /Telegram/i);
  assert.match(privacyPolicy, /Gemini/i);
  assert.match(privacyPolicy, /\/ai on/i);

  assert.match(accountDeletion, /Delete account/i);
  assert.match(accountDeletion, /purge_user_account_data/i);
  assert.match(accountDeletion, /transaction-receipts/);

  assert.match(playDataSafety, /receipt-orphan-cleanup/);
  assert.match(playDataSafety, /dry_run/i);
  assert.match(playDataSafety, /Data Safety/i);
  assert.match(playDataSafety, /READ_SMS/);
});

test("delete-account handler rejects missing auth, arbitrary user_id in body, missing confirmation, and wrong password", async () => {
  const calls = [];
  const baseDeps = {
    async authenticateJwt(token) {
      if (token === "valid-jwt") {
        return { email: "alice@example.com", id: "user-alice" };
      }
      return null;
    },
    async deleteAuthUser(userId) {
      calls.push(["deleteAuthUser", userId]);
    },
    async listUserStoragePaths(userId) {
      calls.push(["listUserStoragePaths", userId]);
      return [`${userId}/ws-1/att-1/receipt.pdf`];
    },
    async purgeUserDatabase(userId) {
      calls.push(["purgeUserDatabase", userId]);
      return { transactions: 2 };
    },
    async removeStoragePaths(paths) {
      calls.push(["removeStoragePaths", paths]);
    },
    async verifyPassword(_email, password) {
      return password === "CorrectPass123";
    },
  };

  // Non-POST rejected
  const getResp = await handleDeleteAccountRequest(
    { authorization: "Bearer valid-jwt", body: {}, method: "GET" },
    baseDeps,
  );
  assert.equal(getResp.status, 405);

  // Missing / invalid JWT rejected
  const noAuthResp = await handleDeleteAccountRequest(
    { authorization: null, body: { confirmation: "DELETE", password: "CorrectPass123" }, method: "POST" },
    baseDeps,
  );
  assert.equal(noAuthResp.status, 401);

  // Arbitrary user_id in body strictly rejected
  const spoofedResp = await handleDeleteAccountRequest(
    {
      authorization: "Bearer valid-jwt",
      body: {
        confirmation: "DELETE",
        password: "CorrectPass123",
        user_id: "user-victim",
      },
      method: "POST",
    },
    baseDeps,
  );
  assert.equal(spoofedResp.status, 403);
  assert.equal(spoofedResp.body.ok, false);

  // Missing explicit DELETE confirmation rejected
  const noConfirmResp = await handleDeleteAccountRequest(
    {
      authorization: "Bearer valid-jwt",
      body: { confirmation: "yes", password: "CorrectPass123" },
      method: "POST",
    },
    baseDeps,
  );
  assert.equal(noConfirmResp.status, 400);

  // Invalid password rejected before touching storage/DB/auth
  const wrongPassResp = await handleDeleteAccountRequest(
    {
      authorization: "Bearer valid-jwt",
      body: { confirmation: "DELETE", password: "WrongPassword" },
      method: "POST",
    },
    baseDeps,
  );
  assert.equal(wrongPassResp.status, 401);
  assert.equal(calls.length, 0);
});

test("delete-account handler removes Storage before DB purge and Auth deletion, and aborts cleanly on partial Storage failure", async () => {
  const order = [];
  const failingResp = await handleDeleteAccountRequest(
    {
      authorization: "Bearer valid-jwt",
      body: { confirmation: "DELETE", password: "CorrectPass123" },
      method: "POST",
    },
    {
      async authenticateJwt() {
        return { email: "alice@example.com", id: "user-alice" };
      },
      async deleteAuthUser(userId) {
        order.push(["deleteAuthUser", userId]);
      },
      async listUserStoragePaths(userId) {
        order.push(["listUserStoragePaths", userId]);
        return [
          `${userId}/ws-1/att-1/a.pdf`,
          `${userId}/ws-1/att-2/b.jpg`,
          "user-other/ws-2/att-3/foreign.jpg",
        ];
      },
      async purgeUserDatabase(userId) {
        order.push(["purgeUserDatabase", userId]);
        return {};
      },
      async removeStoragePaths(paths) {
        order.push(["removeStoragePaths", paths]);
        throw new Error("Storage network timeout");
      },
      async verifyPassword() {
        return true;
      },
    },
  );

  assert.equal(failingResp.status, 500);
  assert.equal(failingResp.body.ok, false);
  assert.equal(failingResp.body.error.retryable, true);
  // Foreign paths must be filtered out and DB/Auth must never run if Storage fails
  assert.deepEqual(order, [
    ["listUserStoragePaths", "user-alice"],
    [
      "removeStoragePaths",
      ["user-alice/ws-1/att-1/a.pdf", "user-alice/ws-1/att-2/b.jpg"],
    ],
  ]);

  const successOrder = [];
  const okResp = await handleDeleteAccountRequest(
    {
      authorization: "Bearer valid-jwt",
      body: { confirmation: "DELETE", password: "CorrectPass123" },
      method: "POST",
    },
    {
      async authenticateJwt() {
        return { email: "alice@example.com", id: "user-alice" };
      },
      async deleteAuthUser(userId) {
        successOrder.push(["deleteAuthUser", userId]);
      },
      async listUserStoragePaths(userId) {
        successOrder.push(["listUserStoragePaths", userId]);
        return [`${userId}/ws-1/att-1/a.pdf`];
      },
      async purgeUserDatabase(userId) {
        successOrder.push(["purgeUserDatabase", userId]);
        return { transactions: 3 };
      },
      async removeStoragePaths(paths) {
        successOrder.push(["removeStoragePaths", paths]);
      },
      async verifyPassword() {
        return true;
      },
    },
  );

  assert.equal(okResp.status, 200);
  assert.equal(okResp.body.ok, true);
  assert.equal(okResp.body.data.deleted, true);
  assert.equal(okResp.body.data.deleted_storage_objects, 1);
  assert.deepEqual(successOrder, [
    ["listUserStoragePaths", "user-alice"],
    ["removeStoragePaths", ["user-alice/ws-1/att-1/a.pdf"]],
    ["purgeUserDatabase", "user-alice"],
    ["deleteAuthUser", "user-alice"],
  ]);
});

test("client deleteAccountWithReauth verifies password, invokes deletion, and only wipes local data after server success", async () => {
  const events = [];

  await assert.rejects(
    () =>
      deleteAccountWithReauth({
        email: "alice@example.com",
        invokeDeleteAccount: async () => {
          events.push("invokeDelete");
        },
        password: "wrong",
        signOut: async () => {
          events.push("signOut");
        },
        verifyCurrentPassword: async () => {
          throw new Error("Invalid login credentials");
        },
        wipeLocalData: async () => {
          events.push("wipeLocal");
        },
      }),
    /current password is incorrect/i,
  );
  assert.deepEqual(events, []);

  await assert.rejects(
    () =>
      deleteAccountWithReauth({
        email: "alice@example.com",
        invokeDeleteAccount: async () => {
          events.push("invokeDeleteFailed");
          throw new Error("Could not delete receipts");
        },
        password: "CorrectPass123",
        signOut: async () => {
          events.push("signOut");
        },
        verifyCurrentPassword: async () => {
          events.push("verify");
        },
        wipeLocalData: async () => {
          events.push("wipeLocal");
        },
      }),
    /Could not delete receipts/,
  );
  assert.deepEqual(events, ["verify", "invokeDeleteFailed"]);

  events.length = 0;
  await deleteAccountWithReauth({
    email: "alice@example.com",
    invokeDeleteAccount: async (password) => {
      events.push(["invokeDelete", password]);
    },
    password: "CorrectPass123",
    signOut: async () => {
      events.push("signOut");
    },
    verifyCurrentPassword: async (email, password) => {
      events.push(["verify", email, password]);
    },
    wipeLocalData: async () => {
      events.push("wipeLocal");
    },
  });
  assert.deepEqual(events, [
    ["verify", "alice@example.com", "CorrectPass123"],
    ["invokeDelete", "CorrectPass123"],
    "wipeLocal",
    "signOut",
  ]);
});

test("isUserScopedStorageKey matches only keys belonging to the deleted user", () => {
  const userA = "11111111-1111-4111-8111-111111111111";
  const userB = "22222222-2222-4222-8222-222222222222";

  const userAKeys = [
    `@finance-tracker/offline/v3/transactions/${userA}/ws-1/2026/12`,
    `@finance-tracker/offline/v3/month-fetched/${userA}/ws-1/2026/12`,
    `@finance-tracker/offline/v3/year-fetched/${userA}/ws-1/2026`,
    `@finance-tracker/offline/v2/pending/${userA}`,
    `@finance-tracker/offline/v2/pending/journal/${userA}`,
    `@finance-tracker/offline/v2/legacy-migrated/${userA}`,
    `@finance-tracker/offline/v3/last-synced/${userA}/ws-1`,
    `@finance-tracker/workspace/v1/${userA}`,
    `@finance_tracker_app_lock_attempts_${userA}`,
  ];

  for (const key of userAKeys) {
    assert.equal(isUserScopedStorageKey(key, userA), true, `Expected match for ${key}`);
    assert.equal(isUserScopedStorageKey(key, userB), false, `Unexpected match for ${key}`);
  }

  assert.equal(isUserScopedStorageKey("finance-tracker-appearance", userA), false);
  assert.equal(isUserScopedStorageKey("@finance-tracker/onboarding-complete", userA), false);
});

test("forward migration 20261205001400_account_deletion_audit.sql enforces service_role security and FK-safe purge order", async () => {
  const sql = await readRepoFile(
    "supabase/migrations/20261205001400_account_deletion_audit.sql",
  );

  assert.match(sql, /create or replace function public\.purge_user_account_data\(/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(
    sql,
    /revoke all on function public\.purge_user_account_data\(uuid\)[\s\S]*from public, anon, authenticated, service_role;/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.purge_user_account_data\(uuid\)[\s\S]*to service_role;/i,
  );

  assert.match(sql, /alter table public\.account_deletion_audit enable row level security;/i);
  assert.match(sql, /revoke all on table public\.account_deletion_audit from public, anon, authenticated;/i);

  const idxAttachments = sql.search(/delete from public\.transaction_attachments/i);
  const idxDrafts = sql.search(/delete from public\.transaction_drafts/i);
  const idxTransactions = sql.search(/delete from public\.transactions/i);
  const idxAccounts = sql.search(/delete from public\.financial_accounts/i);
  const idxGoals = sql.search(/delete from public\.goals/i);
  const idxWorkspaces = sql.search(/delete from public\.workspaces/i);
  const idxProfiles = sql.search(/delete from public\.profiles/i);

  assert.ok(idxAttachments > -1 && idxDrafts > -1 && idxTransactions > -1);
  assert.ok(idxAttachments < idxTransactions, "attachments must delete before transactions");
  assert.ok(idxDrafts < idxTransactions, "drafts must delete before transactions");
  assert.ok(idxTransactions < idxAccounts, "transactions must delete before accounts");
  assert.ok(idxAccounts < idxWorkspaces, "accounts must delete before workspaces");
  assert.ok(idxGoals > -1 && idxGoals < idxWorkspaces, "goals must delete before workspaces");
  assert.ok(idxProfiles > idxWorkspaces, "profiles deleted after workspaces");
});

test("forward migration updates purge_user_account_data to erase statement imports before financial_accounts", async () => {
  const migration = await readRepoFile(
    "supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql",
  );
  assert.match(migration, /create or replace function public\.purge_user_account_data\(/i);
  assert.match(migration, /security definer/i);
  assert.match(migration, /set search_path = ''/i);
  assert.match(
    migration,
    /revoke all on function public\.purge_user_account_data\(uuid\)[\s\S]*from public, anon, authenticated, service_role;/i,
  );
  assert.match(
    migration,
    /grant execute on function public\.purge_user_account_data\(uuid\)\s+to service_role;/i,
  );

  const requiredStatements = [
    /delete from public\.statement_import_commits/i,
    /delete from public\.reconciliation_links/i,
    /delete from public\.statement_import_rows/i,
    /delete from public\.statement_imports/i,
    /delete from public\.bank_statement_templates/i,
    /delete from public\.category_rules/i,
    /delete from public\.workspace_categories/i,
    /delete from public\.goal_contributions/i,
    /delete from public\.goals/i,
    /delete from public\.transaction_attachments/i,
    /delete from public\.draft_receipts/i,
    /telegram_held_receipt_photos/i,
    /delete from public\.transaction_drafts/i,
    /delete from public\.transaction_mutations/i,
    /delete from public\.transactions/i,
    /delete from public\.financial_accounts/i,
    /delete from public\.ai_usage/i,
    /ai_assistant_usage/i,
    /delete from public\.channel_link_codes/i,
    /delete from public\.channel_connections/i,
    /delete from public\.workspace_members/i,
    /delete from public\.workspaces/i,
    /delete from public\.profiles/i,
    /insert into public\.account_deletion_audit/i,
  ];
  for (const pattern of requiredStatements) {
    assert.match(migration, pattern);
  }

  const commitsIdx = migration.search(/delete from public\.statement_import_commits/i);
  const linksIdx = migration.search(/delete from public\.reconciliation_links/i);
  const rowsIdx = migration.search(/delete from public\.statement_import_rows/i);
  const importsIdx = migration.search(/delete from public\.statement_imports/i);
  const templatesIdx = migration.search(/delete from public\.bank_statement_templates/i);
  const rulesIdx = migration.search(/delete from public\.category_rules/i);
  const categoriesIdx = migration.search(/delete from public\.workspace_categories/i);
  const attachmentsIdx = migration.search(/delete from public\.transaction_attachments/i);
  const txIdx = migration.search(/delete from public\.transactions/i);
  const accountsIdx = migration.search(/delete from public\.financial_accounts/i);
  const workspacesIdx = migration.search(/delete from public\.workspaces/i);
  const profilesIdx = migration.search(/delete from public\.profiles/i);

  assert.ok(commitsIdx > -1 && commitsIdx < importsIdx, "statement_import_commits before statement_imports");
  assert.ok(linksIdx > -1 && linksIdx < rowsIdx, "reconciliation_links before statement_import_rows");
  assert.ok(rowsIdx > -1 && rowsIdx < importsIdx, "statement_import_rows before statement_imports");
  assert.ok(importsIdx > -1 && importsIdx < accountsIdx, "statement_imports before financial_accounts");
  assert.ok(templatesIdx > -1 && templatesIdx < accountsIdx, "bank_statement_templates before financial_accounts");
  assert.ok(rulesIdx > -1 && rulesIdx < workspacesIdx, "category_rules before workspaces");
  assert.ok(categoriesIdx > -1 && categoriesIdx < workspacesIdx, "workspace_categories before workspaces");
  assert.ok(attachmentsIdx < txIdx && txIdx < accountsIdx && accountsIdx < workspacesIdx && workspacesIdx < profilesIdx);
});
