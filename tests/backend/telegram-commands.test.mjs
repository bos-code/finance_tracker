import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { buildTransactionDraftInsert } from "../../src/features/drafts/draft-capture.ts";
import {
  handleTelegramUpdate,
  MESSAGES,
  parseCallbackData,
} from "../../supabase/functions/telegram-webhook/handler.ts";

const NOW = new Date("2026-10-22T10:00:00.000Z");
const DRAFT_ID = "7c1f3a52-0d1e-4b6a-9a31-2f5e8b9c4d10";
const TX_ID = "9b2e4c61-1a2b-4c3d-8e4f-1234567890ab";

const CONNECTION = {
  aiAssistEnabled: false,
  defaultAccountId: "account-1",
  defaultCurrency: "NGN",
  id: "conn-1",
  ownerUserId: "user-1",
  workspaceId: "workspace-1",
};

function storedDraft(text, overrides = {}) {
  return {
    ...buildTransactionDraftInsert({
      defaultCurrency: "NGN",
      now: NOW,
      ownerUserId: "user-1",
      source: "telegram",
      sourceMessageId: "555:1",
      text,
      workspaceId: "workspace-1",
    }),
    id: DRAFT_ID,
    ...overrides,
  };
}

function makeTx(overrides = {}) {
  return {
    amount: 2500,
    base_amount: 2500,
    base_currency_code: "NGN",
    category_id: "eat",
    created_at: "2026-10-22T09:00:00.000Z",
    currency_code: "NGN",
    id: TX_ID,
    note: "Lunch",
    source: "telegram",
    transaction_date: "2026-10-22",
    type: "Expenditure",
    ...overrides,
  };
}

function harness({
  claim = "new",
  connection = CONNECTION,
  openDrafts = [],
  recentTransactions = [],
  rangeTransactions = [],
  lastUndoableTransaction = null,
  undoOutcome = "undone",
} = {}) {
  const sent = [];
  const edits = [];
  const answers = [];
  const calls = {
    rangeQueries: [],
    recentQueries: [],
    undoLookup: 0,
    undoExecute: [],
    updateDraft: [],
  };
  const state = {
    connection: connection ? { ...connection } : null,
    lastUndoableTransaction,
    openDrafts: [...openDrafts],
    rangeTransactions: [...rangeTransactions],
    recentTransactions: [...recentTransactions],
    undoOutcome,
  };

  const store = {
    async claimEvent() {
      return claim;
    },
    async finishEvent() {},
    async findConnection() {
      return state.connection;
    },
    async consumeLinkCode() {
      return "invalid";
    },
    async disconnect() {
      return false;
    },
    async setAiAssist() {
      return false;
    },
    async insertDraft() {
      return { draftId: DRAFT_ID, duplicate: false, receiptStored: false };
    },
    async countReviewableDrafts() {
      return state.openDrafts.length;
    },
    async getDraft(_conn, id) {
      return state.openDrafts.find((d) => d.id === id) ?? null;
    },
    async listOpenDrafts(_conn, limit) {
      return state.openDrafts.slice(0, limit);
    },
    async confirmDraft() {
      return { outcome: "confirmed", transactionId: TX_ID };
    },
    async discardDraft() {
      return "discarded";
    },
    async listConfirmedTransactionsInRange(_conn, fromDate, toDate) {
      calls.rangeQueries.push({ fromDate, toDate });
      return state.rangeTransactions.filter(
        (tx) => tx.transaction_date >= fromDate && tx.transaction_date <= toDate,
      );
    },
    async listRecentTransactions(_conn, limit) {
      calls.recentQueries.push(limit);
      return state.recentTransactions.slice(0, limit);
    },
    async findLastUndoableTransaction() {
      calls.undoLookup += 1;
      return state.lastUndoableTransaction;
    },
    async undoTransaction(providerUserId, transactionId) {
      calls.undoExecute.push({ providerUserId, transactionId });
      return state.undoOutcome;
    },
    async updateDraftFields(_conn, draftId, update) {
      calls.updateDraft.push({ draftId, update });
      const idx = state.openDrafts.findIndex((d) => d.id === draftId);
      if (idx === -1) return null;
      state.openDrafts[idx] = { ...state.openDrafts[idx], ...update };
      return state.openDrafts[idx];
    },
  };

  return {
    answers,
    calls,
    deps: {
      answerCallback: async (id, text) => answers.push({ id, text }),
      editMessage: async (chatId, messageId, text) =>
        edits.push({ chatId, messageId, text }),
      now: () => NOW,
      sendMessage: async (chatId, text, options) =>
        sent.push({
          chatId,
          text,
          ...(options?.buttons ? { buttons: options.buttons } : {}),
        }),
      store,
    },
    edits,
    sent,
    state,
  };
}

function cmd(text, updateId = 101) {
  return {
    message: {
      chat: { id: 555, type: "private" },
      from: { id: 777, is_bot: false },
      message_id: updateId,
      text,
    },
    update_id: updateId,
  };
}

function tapCallback(data, updateId = 201) {
  return {
    callback_query: {
      data,
      from: { id: 777, is_bot: false },
      id: "cb-undo-1",
      message: { chat: { id: 555, type: "private" }, message_id: 88 },
    },
    update_id: updateId,
  };
}

// --- /today, /week, /month, /recent -----------------------------------------

test("reporting and command endpoints refuse unlinked chats without querying data", async () => {
  for (const text of ["/today", "/week", "/month", "/recent", "/category food", "/undo"]) {
    const h = harness({ connection: null });
    await handleTelegramUpdate(cmd(text), h.deps);
    assert.equal(h.sent[0].text, MESSAGES.notLinked, text);
    assert.equal(h.calls.rangeQueries.length, 0);
    assert.equal(h.calls.recentQueries.length, 0);
    assert.equal(h.calls.undoLookup, 0);
  }
});

test("/today summarizes confirmed transactions for today using exact decimal math", async () => {
  const h = harness({
    rangeTransactions: [
      makeTx({ amount: 0.1, base_amount: 0.1, type: "Expenditure", transaction_date: "2026-10-22" }),
      makeTx({ id: "t2", amount: 0.2, base_amount: 0.2, category_id: "transport", type: "Expenditure", transaction_date: "2026-10-22" }),
      makeTx({ id: "t3", amount: 100, base_amount: 100, category_id: "salary", type: "Revenue", transaction_date: "2026-10-22" }),
      // Different base currency excluded from workspace totals
      makeTx({ id: "t4", amount: 50, base_amount: 50, base_currency_code: "USD", currency_code: "USD", transaction_date: "2026-10-22" }),
      // Yesterday must not be included
      makeTx({ id: "t5", amount: 9999, base_amount: 9999, transaction_date: "2026-10-21" }),
    ],
  });

  await handleTelegramUpdate(cmd("/TODAY@FinanceTrackerBot"), h.deps);

  assert.deepEqual(h.calls.rangeQueries, [
    { fromDate: "2026-10-22", toDate: "2026-10-22" },
  ]);
  const reply = h.sent[0].text;
  assert.match(reply, /Today \(2026-10-22\)/);
  assert.match(reply, /3 confirmed transactions/);
  assert.match(reply, /Income: 100 NGN/);
  assert.match(reply, /Expenses: 0\.30 NGN/);
  assert.match(reply, /Net: 99\.70 NGN/);
  assert.match(reply, /1 transaction in another base currency/);
  assert.doesNotMatch(reply, /user-1|workspace-1|conn-1|account-1/);
});

test("/week and /month query Monday-Sunday and 1st-lastDay confirmed ranges", async () => {
  const week = harness({
    rangeTransactions: [
      makeTx({ amount: 2500, base_amount: 2500, transaction_date: "2026-10-19" }),
      makeTx({ id: "t2", amount: 1500, base_amount: 1500, transaction_date: "2026-10-22" }),
      makeTx({ id: "t3", amount: 8000, base_amount: 8000, transaction_date: "2026-10-18" }),
    ],
  });
  await handleTelegramUpdate(cmd("/week"), week.deps);
  assert.deepEqual(week.calls.rangeQueries, [
    { fromDate: "2026-10-19", toDate: "2026-10-25" },
  ]);
  assert.match(week.sent[0].text, /This week \(2026-10-19 to 2026-10-25\)/);
  assert.match(week.sent[0].text, /Expenses: 4,000 NGN/);

  const month = harness({ rangeTransactions: [] });
  await handleTelegramUpdate(cmd("/month"), month.deps);
  assert.deepEqual(month.calls.rangeQueries, [
    { fromDate: "2026-10-01", toDate: "2026-10-31" },
  ]);
  assert.match(month.sent[0].text, /This month \(2026-10-01 to 2026-10-31\)/);
  assert.match(month.sent[0].text, /No confirmed transactions/i);
});

test("/recent lists latest confirmed entries cleanly with source labels and zero internal ids", async () => {
  const empty = harness({ recentTransactions: [] });
  await handleTelegramUpdate(cmd("/recent"), empty.deps);
  assert.match(empty.sent[0].text, /No confirmed transactions/i);

  const populated = harness({
    recentTransactions: [
      makeTx({ amount: 2500, category_id: "eat", note: "Lunch at Bistro", source: "telegram" }),
      makeTx({
        id: "tx-2",
        amount: 150000,
        category_id: "salary",
        note: "",
        source: "mobile_app",
        transaction_date: "2026-10-20",
        type: "Revenue",
      }),
    ],
  });
  await handleTelegramUpdate(cmd("/recent"), populated.deps);
  assert.deepEqual(populated.calls.recentQueries, [5]);
  const text = populated.sent[0].text;
  assert.match(text, /2,500 NGN · expense · Eat & drink · 2026-10-22/);
  assert.match(text, /Lunch at Bistro/);
  assert.match(text, /Telegram/);
  assert.match(text, /150,000 NGN · income · Salary · 2026-10-20/);
  assert.match(text, /Manual/);
  assert.doesNotMatch(text, /user-1|workspace-1|conn-1|account-1|tx-2/);
});

// --- /category <name> -------------------------------------------------------

test("/category updates the latest editable draft when category resolves cleanly", async () => {
  const incomplete = storedDraft("spent 2500 at the market");
  assert.ok(incomplete.missing_fields.includes("category_key"));
  assert.equal(incomplete.lifecycle, "needs_review");

  const h = harness({ openDrafts: [incomplete] });
  await handleTelegramUpdate(cmd("/category food"), h.deps);

  assert.equal(h.calls.updateDraft.length, 1);
  assert.equal(h.calls.updateDraft[0].draftId, DRAFT_ID);
  assert.equal(h.calls.updateDraft[0].update.extracted_fields.category_key.value, "eat");
  assert.equal(h.calls.updateDraft[0].update.lifecycle, "pending_confirmation");
  assert.deepEqual(h.calls.updateDraft[0].update.missing_fields, []);
  assert.match(h.sent[0].text, /^Draft ready: 2,500 NGN · expense · Eat & drink/);
  assert.match(h.sent[0].text, /Category set to Eat & drink\./);
  assert.equal(h.sent[0].buttons[0][0].data, `s:${DRAFT_ID}`);
});

test("/category handles missing arg, no pending draft, ambiguous names, type mismatch, and unknown categories", async () => {
  const noArg = harness({ openDrafts: [storedDraft("spent 2500 at the market")] });
  await handleTelegramUpdate(cmd("/category"), noArg.deps);
  assert.match(noArg.sent[0].text, /Send \/category <name>/);
  assert.equal(noArg.calls.updateDraft.length, 0);

  const noDraft = harness({ openDrafts: [] });
  await handleTelegramUpdate(cmd("/category transport"), noDraft.deps);
  assert.equal(noDraft.sent[0].text, MESSAGES.categoryNoPendingDraft);
  assert.equal(noDraft.calls.updateDraft.length, 0);

  const ambiguous = harness({ openDrafts: [storedDraft("spent 2500 at the market")] });
  await handleTelegramUpdate(cmd("/category e"), ambiguous.deps);
  assert.match(ambiguous.sent[0].text, /multiple categories/i);
  assert.match(ambiguous.sent[0].text, /Eat & drink/);
  assert.match(ambiguous.sent[0].text, /Electricity/);
  assert.equal(ambiguous.calls.updateDraft.length, 0);

  const wrongType = harness({ openDrafts: [storedDraft("spent 2500 at the market")] });
  await handleTelegramUpdate(cmd("/category salary"), wrongType.deps);
  assert.match(wrongType.sent[0].text, /income category/i);
  assert.equal(wrongType.calls.updateDraft.length, 0);

  const unknown = harness({ openDrafts: [storedDraft("spent 2500 at the market")] });
  await handleTelegramUpdate(cmd("/category spaceship"), unknown.deps);
  assert.match(unknown.sent[0].text, /couldn’t find a category/i);
  assert.equal(unknown.calls.updateDraft.length, 0);
});

// --- /undo ------------------------------------------------------------------

test("/undo refuses when there is no active Telegram transaction and never touches mobile_app entries", async () => {
  const h = harness({ lastUndoableTransaction: null });
  await handleTelegramUpdate(cmd("/undo"), h.deps);
  assert.equal(h.calls.undoLookup, 1);
  assert.equal(h.calls.undoExecute.length, 0);
  assert.equal(h.sent[0].text, MESSAGES.undoNone);
  assert.equal(h.sent[0].buttons, undefined);
});

test("/undo prompts with Confirm undo and Cancel buttons before deleting", async () => {
  const tx = makeTx({ amount: 2500, category_id: "eat", note: "Lunch" });
  const h = harness({ lastUndoableTransaction: tx });

  await handleTelegramUpdate(cmd("/undo"), h.deps);

  assert.equal(h.calls.undoExecute.length, 0);
  assert.match(h.sent[0].text, /Undo your last Telegram transaction\?/);
  assert.match(h.sent[0].text, /2,500 NGN · expense · Eat & drink · 2026-10-22/);
  assert.doesNotMatch(h.sent[0].text, /user-1|workspace-1|conn-1|account-1/);
  assert.deepEqual(h.sent[0].buttons, [
    [
      { data: `u:${TX_ID}`, text: "✅ Confirm undo" },
      { data: `c:${TX_ID}`, text: "Cancel" },
    ],
  ]);
  for (const button of h.sent[0].buttons.flat()) {
    assert.ok(Buffer.byteLength(button.data) <= 64);
  }
});

test("tapping Cancel aborts /undo without calling the undo RPC", async () => {
  const h = harness();
  await handleTelegramUpdate(tapCallback(`c:${TX_ID}`), h.deps);
  assert.equal(h.calls.undoExecute.length, 0);
  assert.equal(h.edits[0].text, MESSAGES.undoCancelled);
  assert.deepEqual(h.answers, [{ id: "cb-undo-1", text: "Cancelled" }]);
});

test("tapping Confirm undo executes scoped RPC and handles every outcome honestly", async () => {
  const ok = harness({ undoOutcome: "undone" });
  await handleTelegramUpdate(tapCallback(`u:${TX_ID}`), ok.deps);
  assert.deepEqual(ok.calls.undoExecute, [{ providerUserId: "777", transactionId: TX_ID }]);
  assert.equal(ok.edits[0].text, MESSAGES.undoDone);
  assert.deepEqual(ok.answers, [{ id: "cb-undo-1", text: "Undone" }]);

  for (const [outcome, expectedText] of [
    ["already_undone", MESSAGES.undoAlreadyDone],
    ["not_eligible", MESSAGES.undoNotEligible],
    ["not_found", MESSAGES.undoGone],
  ]) {
    const other = harness({ undoOutcome: outcome });
    await handleTelegramUpdate(tapCallback(`u:${TX_ID}`), other.deps);
    assert.equal(other.edits[0].text, expectedText, outcome);
  }

  const unlinked = harness({ connection: null });
  await handleTelegramUpdate(tapCallback(`u:${TX_ID}`), unlinked.deps);
  assert.equal(unlinked.calls.undoExecute.length, 0);
  assert.equal(unlinked.edits.length, 0);
  assert.equal(unlinked.answers[0].text, MESSAGES.notLinkedToast);
});

test("duplicate /undo callback updates are dropped idempotently", async () => {
  const h = harness({ claim: "duplicate", undoOutcome: "undone" });
  const result = await handleTelegramUpdate(tapCallback(`u:${TX_ID}`), h.deps);
  assert.equal(result.status, "duplicate");
  assert.equal(h.calls.undoExecute.length, 0);
  assert.equal(h.edits.length, 0);
});

test("parseCallbackData recognizes undo confirm and cancel payloads without breaking existing prefixes", () => {
  assert.deepEqual(parseCallbackData(`u:${TX_ID.toUpperCase()}`), {
    action: "undo_confirm",
    transactionId: TX_ID,
  });
  assert.deepEqual(parseCallbackData(`c:${TX_ID}`), {
    action: "undo_cancel",
    transactionId: TX_ID,
  });
  assert.equal(parseCallbackData(`x:${TX_ID}`), null);
});

// --- SQL & entrypoint security checks ---------------------------------------

test("undo migration enforces service_role only, active Telegram scope, row lock, and mutate_transaction", async () => {
  const sql = await readFile(
    new URL(
      "../../supabase/migrations/20261208001700_telegram_undo_command.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql, /create or replace function public\.telegram_undo_last_transaction\(/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /c\.status = 'active'/i);
  assert.match(sql, /t\.user_id = v_owner/i);
  assert.match(sql, /t\.workspace_id = v_workspace/i);
  assert.match(sql, /source\s*<>\s*'telegram'|source\s*=\s*'telegram'/i);
  assert.match(sql, /public\.mutate_transaction\([\s\S]*'delete'/i);
  assert.match(sql, /set_config\('request\.jwt\.claim\.sub', v_owner::text, true\)/i);
  assert.match(
    sql,
    /revoke all on function public\.telegram_undo_last_transaction\([^)]*\)\s+from public, anon, authenticated, service_role;/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.telegram_undo_last_transaction\([^)]*\)\s+to service_role;/i,
  );
  assert.doesNotMatch(sql, /^grant[^;]*\bto\s+(anon|authenticated|public)\b/im);
});

test("entrypoint wires scoped confirmed queries, draft updates, and telegram_undo_last_transaction", async () => {
  const entry = await readFile(
    new URL("../../supabase/functions/telegram-webhook/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(entry, /telegram_undo_last_transaction/);
  assert.match(entry, /\.eq\("lifecycle", "confirmed"\)/);
  assert.match(entry, /\.is\("deleted_at", null\)/);
  assert.match(entry, /\.eq\("source", (?:PROVIDER|"telegram")\)/);
  assert.match(entry, /\.eq\("user_id", connection\.ownerUserId\)/);
  assert.match(entry, /\.eq\("workspace_id", connection\.workspaceId\)/);
  assert.doesNotMatch(entry, /console\.\w+\([^)]*(botToken|webhookSecret)/);
});
