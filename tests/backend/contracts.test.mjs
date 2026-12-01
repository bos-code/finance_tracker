import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BACKEND_ERROR_CODES,
  CURRENCY_DETECTION_SOURCES,
  SYNC_STATES,
  TRANSACTION_LIFECYCLE_STATES,
  TRANSACTION_SOURCES,
  apiFailure,
  apiSuccess,
  formatTransactionSourceLabel,
  isTransactionLifecycle,
  isTransactionSource,
  normalizeTransactionLifecycle,
  normalizeTransactionSource,
} from "../../src/contracts/backend.ts";

test("transaction lifecycle and source contracts stay explicit", () => {
  assert.deepEqual(TRANSACTION_LIFECYCLE_STATES, [
    "draft",
    "pending_confirmation",
    "confirmed",
    "needs_review",
    "reversed",
    "deleted",
  ]);
  assert.deepEqual(TRANSACTION_SOURCES, [
    "mobile_app",
    "telegram",
    "whatsapp",
    "web_dashboard",
    "import",
    "statement_import",
    "system",
  ]);
  assert.deepEqual(SYNC_STATES, [
    "local_only",
    "queued",
    "syncing",
    "synced",
    "failed",
    "conflict",
  ]);
  assert.deepEqual(CURRENCY_DETECTION_SOURCES, [
    "device_region",
    "manual",
    "migration",
    "system_default",
  ]);
});

test("API results keep success and failure mutually exclusive", () => {
  const timestamp = "2026-08-03T12:00:00.000Z";
  assert.deepEqual(apiSuccess({ id: "tx-1" }, "req-1", timestamp), {
    data: { id: "tx-1" },
    meta: { request_id: "req-1", timestamp },
    ok: true,
  });
  assert.deepEqual(
    apiFailure(
      {
        code: "VALIDATION_FAILED",
        message: "Check the amount.",
        retryable: false,
      },
      "req-2",
      timestamp,
    ),
    {
      error: {
        code: "VALIDATION_FAILED",
        message: "Check the amount.",
        retryable: false,
      },
      meta: { request_id: "req-2", timestamp },
      ok: false,
    },
  );
});

test("error catalogue has no duplicate codes", () => {
  assert.equal(new Set(BACKEND_ERROR_CODES).size, BACKEND_ERROR_CODES.length);
});

test("transaction source labels map every source and safely fall back", () => {
  assert.equal(formatTransactionSourceLabel("mobile_app"), "Manual");
  assert.equal(formatTransactionSourceLabel("telegram"), "Telegram");
  assert.equal(formatTransactionSourceLabel("whatsapp"), "WhatsApp");
  assert.equal(formatTransactionSourceLabel("web_dashboard"), "Web");
  assert.equal(formatTransactionSourceLabel("import"), "Import");
  assert.equal(formatTransactionSourceLabel("statement_import"), "Statement import");
  assert.equal(formatTransactionSourceLabel("system"), "System");
  assert.equal(formatTransactionSourceLabel(null), "Manual");
  assert.equal(formatTransactionSourceLabel("unknown_source"), "Manual");
});

test("source and lifecycle normalizers preserve canonical values and fall back safely", async () => {
  for (const source of TRANSACTION_SOURCES) {
    assert.equal(isTransactionSource(source), true);
    assert.equal(normalizeTransactionSource(source), source);
  }
  assert.equal(isTransactionSource("sms_capture"), false);
  assert.equal(isTransactionSource("notification_capture"), false);
  assert.equal(normalizeTransactionSource("legacy_unknown"), "mobile_app");
  assert.equal(normalizeTransactionSource(undefined), "mobile_app");

  for (const lifecycle of TRANSACTION_LIFECYCLE_STATES) {
    assert.equal(isTransactionLifecycle(lifecycle), true);
    assert.equal(normalizeTransactionLifecycle(lifecycle), lifecycle);
  }
  assert.equal(normalizeTransactionLifecycle("unexpected"), "confirmed");

  const offlineStoreUrl = new URL(
    "../../src/services/offline/offline-store.ts",
    import.meta.url,
  );
  const offlineStore = await readFile(offlineStoreUrl, "utf8");
  assert.match(offlineStore, /normalizeTransactionSource\(/);
  assert.match(offlineStore, /normalizeTransactionLifecycle\(/);
  assert.doesNotMatch(offlineStore, /\["mobile_app",\s*"telegram"/);
});
