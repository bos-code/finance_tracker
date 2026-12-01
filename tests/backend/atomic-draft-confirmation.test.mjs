import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { confirmTransactionDraftAtomically } from "../../src/features/drafts/draft-confirmation.ts";
import {
  draftTransactionIdempotencyKey,
  transactionInsertFromDraft,
} from "../../src/features/drafts/draft-finalization.ts";
import { buildTransactionDraftInsert } from "../../src/features/drafts/draft-capture.ts";
import { BackendError } from "../../src/services/backend/errors.ts";

const NOW = new Date("2026-12-01T12:00:00.000Z");

function readyDraft(overrides = {}) {
  return {
    ...buildTransactionDraftInsert({
      defaultCurrency: "NGN",
      now: NOW,
      ownerUserId: "user-1",
      source: "mobile_app",
      sourceMessageId: null,
      text: "Spent 2500 on lunch today",
      workspaceId: "workspace-1",
    }),
    id: "draft-1",
    lifecycle: "pending_confirmation",
    missing_fields: [],
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

/**
 * In-memory simulator mirroring the transactional semantics of
 * `public.confirm_transaction_draft` + `mutate_transaction` +
 * `handle_transaction_draft_write`.
 */
function createTransactionalRpcSimulator({
  authenticatedUserId = "user-1",
  drafts = [readyDraft()],
} = {}) {
  const draftMap = new Map(drafts.map((d) => [d.id, structuredClone(d)]));
  const transactions = new Map();
  const mutations = new Map();
  let callCount = 0;

  return {
    draftMap,
    transactions,
    mutations,
    get callCount() {
      return callCount;
    },
    async rpc(fnName, params, { mode = "commit" } = {}) {
      assert.equal(fnName, "confirm_transaction_draft");
      callCount += 1;

      if (!authenticatedUserId) {
        return {
          data: null,
          error: { code: "42501", message: "Authentication required." },
        };
      }

      const draft = draftMap.get(params.p_draft_id);
      if (!draft) {
        return {
          data: null,
          error: { code: "P0002", message: "Transaction draft not found." },
        };
      }
      if (
        draft.owner_user_id !== authenticatedUserId ||
        (params.p_workspace_id && draft.workspace_id !== params.p_workspace_id)
      ) {
        return {
          data: null,
          error: {
            code: "42501",
            message: "Not allowed to confirm this transaction draft.",
          },
        };
      }

      // Snapshot state before executing the single transaction so rollback restores all tables.
      const snapshotDraft = structuredClone(draft);
      const snapshotTransactions = structuredClone(transactions);
      const snapshotMutations = structuredClone(mutations);

      const rollback = () => {
        draftMap.set(draft.id, snapshotDraft);
        transactions.clear();
        for (const [k, v] of snapshotTransactions) transactions.set(k, v);
        mutations.clear();
        for (const [k, v] of snapshotMutations) mutations.set(k, v);
      };

      const idempotencyKey = draftTransactionIdempotencyKey(draft.id);
      const normalizedAmount = Number(Number(params.p_amount).toFixed(2));
      const normalizedRate = Number(Number(params.p_exchange_rate ?? 1).toFixed(8));
      const normalizedCurrency = String(params.p_currency_code).trim().toUpperCase();
      const normalizedBaseCurrency = String(params.p_base_currency_code)
        .trim()
        .toUpperCase();
      const normalizedNote = String(params.p_note ?? "").trim();

      const matchesCommitted = (tx) =>
        tx.account_id === params.p_account_id &&
        tx.type === params.p_type &&
        Number(Number(tx.amount).toFixed(2)) === normalizedAmount &&
        (tx.note ?? "") === normalizedNote &&
        tx.category_id === params.p_category_id &&
        tx.transaction_date === params.p_transaction_date &&
        tx.currency_code.toUpperCase() === normalizedCurrency &&
        tx.base_currency_code.toUpperCase() === normalizedBaseCurrency &&
        Number(Number(tx.exchange_rate).toFixed(8)) === normalizedRate;

      if (draft.lifecycle === "confirmed") {
        const existingTx = transactions.get(draft.confirmed_transaction_id);
        if (existingTx && matchesCommitted(existingTx)) {
          return {
            data: { draft: structuredClone(draft), transaction: structuredClone(existingTx) },
            error: null,
          };
        }
        return {
          data: null,
          error: {
            code: "23505",
            message:
              "This draft was already confirmed with different transaction details.",
          },
        };
      }

      if (new Date(draft.expires_at).getTime() <= NOW.getTime()) {
        return {
          data: null,
          error: { code: "22023", message: "This transaction draft has expired." },
        };
      }

      if (mode === "rollback_mid_tx") {
        rollback();
        return {
          data: null,
          error: {
            code: "XX000",
            message: "Simulated trigger failure rolled back draft confirmation.",
          },
        };
      }

      const txId = `tx-${transactions.size + 1}`;
      const txRecord = {
        id: txId,
        user_id: authenticatedUserId,
        workspace_id: draft.workspace_id,
        account_id: params.p_account_id,
        type: params.p_type,
        amount: normalizedAmount,
        note: normalizedNote,
        category_id: params.p_category_id,
        transaction_date: params.p_transaction_date,
        currency_code: normalizedCurrency,
        base_currency_code: normalizedBaseCurrency,
        exchange_rate: normalizedRate,
        base_amount: Number((normalizedAmount * normalizedRate).toFixed(2)),
        source: draft.source,
        revision: 1,
        deleted_at: null,
        created_at: NOW.toISOString(),
        updated_at: NOW.toISOString(),
      };
      transactions.set(txId, txRecord);
      mutations.set(`${authenticatedUserId}:${idempotencyKey}`, {
        transaction_id: txId,
        request_payload: {
          amount: normalizedAmount,
          account_id: params.p_account_id,
          category_id: params.p_category_id,
          note: normalizedNote,
          transaction_date: params.p_transaction_date,
          type: params.p_type,
        },
      });

      draft.lifecycle = "confirmed";
      draft.confirmed_transaction_id = txId;
      draft.updated_at = NOW.toISOString();
      draftMap.set(draft.id, draft);

      if (mode === "timeout_after_commit") {
        return {
          data: null,
          error: { message: "Network request failed: timeout waiting for response" },
        };
      }

      return {
        data: {
          draft: structuredClone(draft),
          transaction: structuredClone(txRecord),
        },
        error: null,
      };
    },
  };
}

test("timeout after server commit retries cleanly without duplicating the transaction", async () => {
  const sim = createTransactionalRpcSimulator();
  const draft = readyDraft();
  const context = {
    accountId: "account-1",
    baseCurrencyCode: "NGN",
    now: NOW,
    ownerUserId: "user-1",
    workspaceId: "workspace-1",
  };

  let attempt = 0;
  const rpcInvoker = async (fnName, params) => {
    attempt += 1;
    return sim.rpc(fnName, params, {
      mode: attempt === 1 ? "timeout_after_commit" : "commit",
    });
  };

  await assert.rejects(
    () =>
      confirmTransactionDraftAtomically({
        draft,
        context,
        invokeRpc: rpcInvoker,
      }),
    (error) => error instanceof BackendError && error.code === "NETWORK_UNAVAILABLE",
  );

  assert.equal(sim.transactions.size, 1);

  const retried = await confirmTransactionDraftAtomically({
    draft,
    context,
    invokeRpc: rpcInvoker,
  });

  assert.equal(sim.transactions.size, 1);
  assert.equal(retried.draft.lifecycle, "confirmed");
  assert.equal(retried.draft.confirmed_transaction_id, retried.transaction.id);
  assert.equal(retried.transaction.amount, 2500);
});

test("edit-before-retry after server commit rejects with CONFLICT and never duplicates", async () => {
  const sim = createTransactionalRpcSimulator();
  const initialDraft = readyDraft();
  const context = {
    accountId: "account-1",
    baseCurrencyCode: "NGN",
    now: NOW,
    ownerUserId: "user-1",
    workspaceId: "workspace-1",
  };

  await assert.rejects(
    () =>
      confirmTransactionDraftAtomically({
        draft: initialDraft,
        context,
        invokeRpc: (fnName, params) =>
          sim.rpc(fnName, params, { mode: "timeout_after_commit" }),
      }),
    (error) => error instanceof BackendError && error.code === "NETWORK_UNAVAILABLE",
  );

  const editedDraft = readyDraft({
    extracted_fields: {
      ...initialDraft.extracted_fields,
      amount: { value: 4200, confidence: 1, reason: "Edited by user before retry" },
    },
  });

  await assert.rejects(
    () =>
      confirmTransactionDraftAtomically({
        draft: editedDraft,
        context,
        invokeRpc: (fnName, params) => sim.rpc(fnName, params, { mode: "commit" }),
      }),
    (error) => error instanceof BackendError && error.code === "CONFLICT",
  );

  assert.equal(sim.transactions.size, 1);
  const [saved] = [...sim.transactions.values()];
  assert.equal(saved.amount, 2500);
});

test("rollback on failed confirmation leaves draft editable and retry confirms atomically", async () => {
  const sim = createTransactionalRpcSimulator();
  const initialDraft = readyDraft();
  const context = {
    accountId: "account-1",
    baseCurrencyCode: "NGN",
    now: NOW,
    ownerUserId: "user-1",
    workspaceId: "workspace-1",
  };

  await assert.rejects(
    () =>
      confirmTransactionDraftAtomically({
        draft: initialDraft,
        context,
        invokeRpc: (fnName, params) =>
          sim.rpc(fnName, params, { mode: "rollback_mid_tx" }),
      }),
    (error) => error instanceof BackendError && error.code === "DRAFT_WRITE_FAILED",
  );

  assert.equal(sim.transactions.size, 0);
  assert.equal(sim.draftMap.get("draft-1")?.lifecycle, "pending_confirmation");

  const editedDraft = readyDraft({
    extracted_fields: {
      ...initialDraft.extracted_fields,
      amount: { value: 3100, confidence: 1, reason: "Updated after failed attempt" },
    },
  });

  const confirmed = await confirmTransactionDraftAtomically({
    draft: editedDraft,
    context,
    invokeRpc: (fnName, params) => sim.rpc(fnName, params, { mode: "commit" }),
  });

  assert.equal(sim.transactions.size, 1);
  assert.equal(confirmed.transaction.amount, 3100);
  assert.equal(confirmed.draft.lifecycle, "confirmed");
  assert.equal(confirmed.draft.confirmed_transaction_id, confirmed.transaction.id);
});

test("rejects unauthenticated callers and cross-user/workspace drafts cleanly", async () => {
  const unauthSim = createTransactionalRpcSimulator({ authenticatedUserId: null });
  const draft = readyDraft();
  const context = {
    accountId: "account-1",
    baseCurrencyCode: "NGN",
    now: NOW,
    ownerUserId: "user-1",
    workspaceId: "workspace-1",
  };

  await assert.rejects(
    () =>
      confirmTransactionDraftAtomically({
        draft,
        context,
        invokeRpc: (fnName, params) => unauthSim.rpc(fnName, params),
      }),
    (error) => error instanceof BackendError && error.code === "PERMISSION_DENIED",
  );

  const otherUserDraft = readyDraft({ owner_user_id: "user-2" });
  assert.throws(
    () => transactionInsertFromDraft(otherUserDraft, context),
    (error) => error instanceof BackendError && error.code === "PERMISSION_DENIED",
  );
});

test("forward migration defines secure atomic confirm_transaction_draft RPC and app uses it", async () => {
  const migrationSql = await readFile(
    new URL(
      "../../supabase/migrations/20261201001000_atomic_draft_confirmation.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const draftService = await readFile(
    new URL("../../src/services/supabase/draft-service.ts", import.meta.url),
    "utf8",
  );
  const finalizeHook = await readFile(
    new URL("../../src/hooks/use-finalize-transaction-draft.ts", import.meta.url),
    "utf8",
  );
  const telegramSql = await readFile(
    new URL(
      "../../supabase/migrations/20261101000800_telegram_draft_confirmation.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(migrationSql, /create or replace function public\.confirm_transaction_draft\(/i);
  assert.match(migrationSql, /security definer/i);
  assert.match(migrationSql, /set search_path = ''/i);
  assert.match(migrationSql, /for update/i);
  assert.match(migrationSql, /public\.mutate_transaction\(/i);
  assert.match(migrationSql, /'transaction:draft:' \|\| p_draft_id::text/i);
  assert.match(migrationSql, /revoke all on function public\.confirm_transaction_draft/i);
  assert.match(migrationSql, /grant execute on function public\.confirm_transaction_draft[\s\S]*to authenticated;/i);
  assert.doesNotMatch(migrationSql, /^grant[^;]*\bto\s+(anon|public)\b/im);

  assert.match(draftService, /confirm_transaction_draft/);
  assert.match(draftService, /confirmTransactionDraftAtomically/);
  assert.doesNotMatch(finalizeHook, /createTransaction\(/);
  assert.doesNotMatch(finalizeHook, /confirmTransactionDraft\(/);
  assert.match(telegramSql, /create or replace function public\.telegram_confirm_draft/i);
});
