import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ALL_CATEGORIES,
  UNCATEGORIZED_CATEGORY_ID,
  mergeWorkspaceCategories,
  resolveCategory,
} from "../../src/constants/categories.ts";
import {
  freezeOperationForDispatch,
  migratePendingOpRecord,
} from "../../src/features/transactions/offline-queue.ts";
import {
  filterLedgerTransactions,
  resolveLedgerSearchRange,
} from "../../src/features/transactions/ledger-search.ts";

test("forward migration defines opening_balance, workspace_categories RLS, and security definer RPCs", async () => {
  const sql = await readFile(
    new URL(
      "../../supabase/migrations/20261204001300_accounts_categories_and_receipts.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(sql, /alter table public\.financial_accounts/i);
  assert.match(sql, /opening_balance numeric\(12,\s*2\) not null default 0/i);

  assert.match(sql, /create table if not exists public\.workspace_categories/i);
  assert.match(sql, /unique \(workspace_id, category_id\)/i);
  assert.match(sql, /alter table public\.workspace_categories enable row level security/i);
  assert.match(sql, /public\.is_workspace_member\(workspace_id\)/i);
  assert.match(sql, /uncategorized/i);

  for (const fnName of [
    "create_financial_account",
    "update_financial_account",
    "archive_financial_account",
    "upsert_workspace_category",
  ]) {
    assert.match(
      sql,
      new RegExp(`create or replace function public\\.${fnName}\\(`, "i"),
    );
    assert.match(
      sql,
      new RegExp(
        `create or replace function public\\.${fnName}[\\s\\S]*?security definer[\\s\\S]*?set search_path = ''`,
        "i",
      ),
    );
    assert.match(
      sql,
      new RegExp(
        `grant execute on function public\\.${fnName}[\\s\\S]*?to authenticated;`,
        "i",
      ),
    );
  }
});

test("uncategorized fallback and workspace category merging preserve built-in and custom categories", () => {
  assert.equal(UNCATEGORIZED_CATEGORY_ID, "uncategorized");
  assert.equal(ALL_CATEGORIES.uncategorized.id, "uncategorized");

  const merged = mergeWorkspaceCategories("Expenditure", [
    {
      category_id: "eat",
      created_at: "2026-12-01T00:00:00Z",
      icon_name: "coffee-outline",
      id: "wc-1",
      is_archived: false,
      label: "Meals",
      signal_color: "#22c55e",
      type: "Expenditure",
      updated_at: "2026-12-01T00:00:00Z",
      workspace_id: "ws-1",
    },
    {
      category_id: "pet_care",
      created_at: "2026-12-01T00:00:00Z",
      icon_name: "paw-outline",
      id: "wc-2",
      is_archived: false,
      label: "Pet Care",
      signal_color: "#f97316",
      type: "Expenditure",
      updated_at: "2026-12-01T00:00:00Z",
      workspace_id: "ws-1",
    },
  ]);

  assert.equal(merged.find((c) => c.id === "eat")?.label, "Meals");
  assert.equal(merged.find((c) => c.id === "eat")?.icon, "coffee-outline");
  assert.equal(merged.find((c) => c.id === "pet_care")?.label, "Pet Care");
  assert.ok(merged.some((c) => c.id === "uncategorized"));

  assert.equal(resolveCategory("missing_cat", []).id, "uncategorized");
  assert.equal(resolveCategory("pet_care", merged).label, "Pet Care");
});

test("PendingCreate preserves staged offline receipt metadata across migration and freeze", () => {
  const migrated = migratePendingOpRecord({
    id: "op_create_1",
    idempotencyKey: "transaction:create:offline_receipt_1",
    opType: "create",
    payload: {
      data: {
        account_id: "acc-1",
        amount: 4200,
        base_currency_code: "NGN",
        category_id: "eat",
        currency_code: "NGN",
        exchange_rate: 1,
        note: "Groceries",
        transaction_date: "2026-12-01",
        type: "Expenditure",
        user_id: "u1",
        workspace_id: "w1",
      },
      pendingAttachment: {
        fileName: "receipt.jpg",
        localUri: "file:///app/documents/staged-receipts/tmp_1/receipt.jpg",
        mimeType: "image/jpeg",
        pageCount: null,
        sha256: "a".repeat(64),
        sizeBytes: 2048,
      },
      source: "mobile_app",
      tempId: "local_1",
    },
    retryCount: 0,
    status: "queued",
    userId: "u1",
  });

  assert.ok(migrated && migrated.opType === "create");
  assert.deepEqual(migrated.payload.pendingAttachment, {
    fileName: "receipt.jpg",
    localUri: "file:///app/documents/staged-receipts/tmp_1/receipt.jpg",
    mimeType: "image/jpeg",
    pageCount: null,
    sha256: "a".repeat(64),
    sizeBytes: 2048,
  });

  const frozen = freezeOperationForDispatch(migrated, 5000);
  assert.deepEqual(
    frozen.payload.pendingAttachment,
    migrated.payload.pendingAttachment,
  );
});

test("multi-month search range and account filter isolate matching ledger transactions", () => {
  const range = resolveLedgerSearchRange({
    preset: "last_3_months",
    referenceMonth: 12,
    referenceYear: 2026,
  });
  assert.equal(range.isMultiMonth, true);
  assert.equal(range.startDate, "2026-10-01");
  assert.equal(range.endDate, "2026-12-31");

  const rows = [
    {
      account_id: "acc-cash",
      amount: 1500,
      category_id: "eat",
      currency_code: "NGN",
      id: "tx-1",
      note: "Lunch via Telegram",
      source: "telegram",
      sync_state: "synced",
      transaction_date: "2026-10-15",
      type: "Expenditure",
    },
    {
      account_id: "acc-bank",
      amount: 50000,
      category_id: "salary",
      currency_code: "NGN",
      id: "tx-2",
      note: "Monthly salary",
      source: "mobile_app",
      sync_state: "synced",
      transaction_date: "2026-11-28",
      type: "Revenue",
    },
  ];

  const byAccount = filterLedgerTransactions(rows, {
    accountId: "acc-cash",
    filter: "all",
    query: "",
  });
  assert.deepEqual(
    byAccount.map((tx) => tx.id),
    ["tx-1"],
  );

  const byQueryAcrossMonths = filterLedgerTransactions(rows, {
    accountId: "all",
    filter: "all",
    query: "telegram",
  });
  assert.deepEqual(
    byQueryAcrossMonths.map((tx) => tx.id),
    ["tx-1"],
  );
});
