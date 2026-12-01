import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  acceptValidatedNewRows,
  approveStatementRowAsNew,
  buildAccountReconciliationSummary,
  buildStatementCommitPayloadDigest,
  bulkAcceptAllStatementRows,
  commitStatementImportAtomically,
  detectTransferHints,
  editStatementRowDetails,
  linkStatementRowToExisting,
  skipStatementRow,
  undoStatementImportAtomically,
  validateStatementImportForCommit,
} from "../../src/features/imports/statement-commit.ts";
import { calcMonthSummary } from "../../src/features/transactions/analytics.ts";
import { BackendError } from "../../src/services/backend/errors.ts";

const NOW_ISO = "2026-12-01T12:00:00.000Z";

function makeRow(overrides = {}) {
  return {
    account_id: "acc-bank-1",
    amount: 5000,
    amount_minor: 500000,
    balance: 95000,
    balance_minor: 9500000,
    balance_verified: true,
    category_id: "eat",
    category_source: "keyword",
    committed_transaction_id: null,
    created_at: NOW_ISO,
    currency_code: "NGN",
    fingerprint: "a".repeat(64),
    id: "row-1",
    import_id: "imp-1",
    match_confidence: 0,
    match_status: "new",
    matched_transaction_id: null,
    narration: "POS Chicken Republic",
    normalized_merchant: "chicken republic",
    occurrence_index: 1,
    raw_description: "POS CHICKEN REPUBLIC LEKKI",
    review_decision: "pending",
    row_index: 0,
    transaction_date: "2026-11-15",
    type: "Expenditure",
    updated_at: NOW_ISO,
    user_id: "user-1",
    validation_flags: [],
    value_date: null,
    workspace_id: "ws-1",
    ...overrides,
  };
}

function makeImport(overrides = {}) {
  return {
    account_id: "acc-bank-1",
    balance_check_details: { checkedTransitions: 2, mismatches: [], reason: null },
    balance_check_status: "verified",
    committed_at: null,
    conflict_count: 0,
    created_at: NOW_ISO,
    currency_code: "NGN",
    failure_reason: null,
    file_hash: "b".repeat(64),
    file_name: "november.csv",
    file_size_bytes: 1024,
    id: "imp-1",
    matched_count: 0,
    mime_type: "text/csv",
    new_count: 1,
    probable_count: 0,
    source_retained: false,
    statement_order: "ascending",
    status: "ready_for_review",
    storage_bucket: "statement-imports",
    storage_path: null,
    template_id: null,
    total_rows: 1,
    undone_at: null,
    updated_at: NOW_ISO,
    user_id: "user-1",
    workspace_id: "ws-1",
    ...overrides,
  };
}

/**
 * In-memory simulator mirroring the transactional semantics of
 * `public.commit_statement_import` and `public.undo_statement_import`.
 */
function createStatementRpcSimulator({
  authenticatedUserId = "user-1",
  imports = [makeImport()],
  rows = [],
  transactions = [],
  workspaceCurrency = "NGN",
  workspaceMembers = new Set(["ws-1:user-1"]),
} = {}) {
  const importMap = new Map(imports.map((imp) => [imp.id, structuredClone(imp)]));
  const rowMap = new Map(rows.map((r) => [r.id, structuredClone(r)]));
  const txMap = new Map(transactions.map((tx) => [tx.id, structuredClone(tx)]));
  const linkMap = new Map();
  const commitJournal = new Map();

  return {
    importMap,
    rowMap,
    txMap,
    linkMap,
    commitJournal,
    async rpc(fnName, params, { mode = "commit" } = {}) {
      if (!authenticatedUserId) {
        return {
          data: null,
          error: { code: "42501", message: "Authentication required." },
        };
      }

      if (fnName === "commit_statement_import") {
        const imp = importMap.get(params.p_import_id);
        if (!imp) {
          return { data: null, error: { code: "P0002", message: "Statement import not found." } };
        }
        if (
          imp.user_id !== authenticatedUserId ||
          imp.workspace_id !== params.p_workspace_id ||
          !workspaceMembers.has(`${imp.workspace_id}:${authenticatedUserId}`)
        ) {
          return {
            data: null,
            error: { code: "42501", message: "Not allowed to commit this statement import." },
          };
        }

        const importRows = [...rowMap.values()]
          .filter((r) => r.import_id === imp.id)
          .sort((a, b) => a.row_index - b.row_index);

        const digest = buildStatementCommitPayloadDigest(imp.id, imp.workspace_id, importRows);
        const journalKey = `${authenticatedUserId}:${params.p_idempotency_key}`;
        const existingJournal = commitJournal.get(journalKey);

        if (existingJournal) {
          if (
            existingJournal.importId !== imp.id ||
            existingJournal.workspaceId !== imp.workspace_id ||
            existingJournal.digest !== digest
          ) {
            return {
              data: null,
              error: {
                code: "23505",
                message: "Statement import idempotency key reused with different payload.",
              },
            };
          }
          return {
            data: { ...structuredClone(existingJournal.result), replayed: true },
            error: null,
          };
        }

        if (imp.status === "committed") {
          return {
            data: null,
            error: { code: "23505", message: "Statement import already committed." },
          };
        }

        // Snapshot for single-transaction rollback
        const snapImp = structuredClone(importMap);
        const snapRows = structuredClone(rowMap);
        const snapTx = structuredClone(txMap);
        const snapLinks = structuredClone(linkMap);
        const snapJournal = structuredClone(commitJournal);
        const rollback = () => {
          importMap.clear();
          for (const [k, v] of snapImp) importMap.set(k, v);
          rowMap.clear();
          for (const [k, v] of snapRows) rowMap.set(k, v);
          txMap.clear();
          for (const [k, v] of snapTx) txMap.set(k, v);
          linkMap.clear();
          for (const [k, v] of snapLinks) linkMap.set(k, v);
          commitJournal.clear();
          for (const [k, v] of snapJournal) commitJournal.set(k, v);
        };

        const validation = validateStatementImportForCommit(importRows, {
          balanceCheckStatus: imp.balance_check_status,
        });
        if (!validation.canCommit) {
          return {
            data: null,
            error: {
              code: "22023",
              message: validation.blockers[0]?.message ?? "Import has unresolved rows.",
            },
          };
        }

        const createdTransactionIds = [];
        let createdCount = 0;
        let linkedCount = 0;
        let skippedCount = 0;

        for (let idx = 0; idx < importRows.length; idx += 1) {
          const r = importRows[idx];
          if (r.review_decision === "skipped") {
            skippedCount += 1;
            continue;
          }

          if (mode === "fail_mid_batch" && idx >= 1) {
            rollback();
            return {
              data: null,
              error: { code: "XX000", message: "Simulated mid-batch trigger failure." },
            };
          }

          if (r.match_status === "new" && r.review_decision === "approved") {
            const txId = `tx-stmt-${txMap.size + 1}`;
            const tx = {
              id: txId,
              user_id: authenticatedUserId,
              workspace_id: imp.workspace_id,
              account_id: imp.account_id,
              type: r.type,
              amount: r.amount,
              note: r.narration,
              category_id: r.category_id,
              transaction_date: r.transaction_date,
              currency_code: r.currency_code,
              base_currency_code: workspaceCurrency,
              exchange_rate: 1,
              base_amount: r.amount,
              source: "statement_import",
              lifecycle: "confirmed",
              revision: 1,
              deleted_at: null,
              created_at: NOW_ISO,
              updated_at: NOW_ISO,
            };
            txMap.set(txId, tx);
            r.committed_transaction_id = txId;
            rowMap.set(r.id, r);
            linkMap.set(r.id, {
              id: `link-${r.id}`,
              user_id: authenticatedUserId,
              workspace_id: imp.workspace_id,
              account_id: imp.account_id,
              import_id: imp.id,
              import_row_id: r.id,
              transaction_id: txId,
              fingerprint: r.fingerprint,
              link_status: "imported",
            });
            createdTransactionIds.push(txId);
            createdCount += 1;
          } else if (r.matched_transaction_id) {
            const target = txMap.get(r.matched_transaction_id);
            if (!target || target.deleted_at !== null || target.lifecycle === "deleted") {
              rollback();
              return {
                data: null,
                error: { code: "P0002", message: "Matched transaction not found." },
              };
            }
            linkMap.set(r.id, {
              id: `link-${r.id}`,
              user_id: authenticatedUserId,
              workspace_id: imp.workspace_id,
              account_id: imp.account_id,
              import_id: imp.id,
              import_row_id: r.id,
              transaction_id: target.id,
              fingerprint: r.fingerprint,
              link_status: "matched",
            });
            linkedCount += 1;
          }
        }

        imp.status = "committed";
        imp.committed_at = NOW_ISO;
        imp.updated_at = NOW_ISO;
        importMap.set(imp.id, imp);

        const result = {
          import: structuredClone(imp),
          created_count: createdCount,
          linked_count: linkedCount,
          skipped_count: skippedCount,
          created_transaction_ids: createdTransactionIds,
          replayed: false,
        };
        commitJournal.set(journalKey, {
          importId: imp.id,
          workspaceId: imp.workspace_id,
          digest,
          result,
        });

        if (mode === "timeout_after_commit") {
          return {
            data: null,
            error: { message: "Network request failed: timeout waiting for response" },
          };
        }

        return { data: structuredClone(result), error: null };
      }

      if (fnName === "undo_statement_import") {
        const imp = importMap.get(params.p_import_id);
        if (!imp) {
          return { data: null, error: { code: "P0002", message: "Statement import not found." } };
        }
        if (
          imp.user_id !== authenticatedUserId ||
          imp.workspace_id !== params.p_workspace_id ||
          !workspaceMembers.has(`${imp.workspace_id}:${authenticatedUserId}`)
        ) {
          return {
            data: null,
            error: { code: "42501", message: "Not allowed to undo this statement import." },
          };
        }
        if (imp.status === "undone") {
          return {
            data: {
              import: structuredClone(imp),
              deleted_count: 0,
              preserved_linked_count: 0,
            },
            error: null,
          };
        }
        if (imp.status !== "committed" && imp.status !== "partially_committed") {
          return {
            data: null,
            error: { code: "22023", message: "Only committed statement imports can be undone." },
          };
        }

        let deletedCount = 0;
        let preservedLinkedCount = 0;
        for (const r of rowMap.values()) {
          if (r.import_id !== imp.id) continue;
          if (r.committed_transaction_id) {
            const tx = txMap.get(r.committed_transaction_id);
            if (tx && tx.source === "statement_import" && tx.lifecycle !== "deleted") {
              tx.lifecycle = "deleted";
              tx.deleted_at = NOW_ISO;
              tx.revision += 1;
              txMap.set(tx.id, tx);
              deletedCount += 1;
            }
          } else if (r.matched_transaction_id && r.review_decision !== "skipped") {
            const linked = linkMap.get(r.id);
            if (linked && linked.link_status === "matched") {
              preservedLinkedCount += 1;
            }
          }
        }

        for (const [linkKey, link] of [...linkMap.entries()]) {
          if (link.import_id === imp.id) {
            linkMap.delete(linkKey);
          }
        }

        imp.status = "undone";
        imp.undone_at = NOW_ISO;
        imp.updated_at = NOW_ISO;
        importMap.set(imp.id, imp);

        return {
          data: {
            import: structuredClone(imp),
            deleted_count: deletedCount,
            preserved_linked_count: preservedLinkedCount,
          },
          error: null,
        };
      }

      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  };
}

test("#52 review guards block bulk accept-all on ambiguous/failed rows and allow safe per-row resolution", () => {
  const newRow = makeRow({ id: "row-new", row_index: 0, match_status: "new", review_decision: "pending" });
  const probableRow = makeRow({
    id: "row-prob",
    row_index: 1,
    match_status: "probable_match",
    matched_transaction_id: "tx-manual-1",
    match_confidence: 0.72,
    review_decision: "pending",
  });
  const conflictRow = makeRow({
    id: "row-conf",
    row_index: 2,
    match_status: "conflict",
    matched_transaction_id: "tx-manual-2",
    review_decision: "pending",
  });
  const balanceFailedRow = makeRow({
    id: "row-bal",
    row_index: 3,
    match_status: "new",
    balance_verified: false,
    validation_flags: ["balance_failed"],
    review_decision: "pending",
  });
  const errorRow = makeRow({
    id: "row-err",
    row_index: 4,
    match_status: "new",
    validation_flags: ["error"],
    review_decision: "pending",
  });

  const rows = [newRow, probableRow, conflictRow, balanceFailedRow, errorRow];

  // Bulk "accept all" MUST block when ambiguous/failed/error rows exist
  assert.throws(
    () => bulkAcceptAllStatementRows(rows, { balanceCheckStatus: "failed" }),
    (err) => err instanceof BackendError && err.code === "VALIDATION_FAILED",
  );

  const check = validateStatementImportForCommit(rows, { balanceCheckStatus: "failed" });
  assert.equal(check.canBulkAcceptAll, false);
  assert.equal(check.canCommit, false);
  assert.ok(check.blockers.length >= 4);

  // Accepting validated new rows only approves clean `new` rows and leaves ambiguous rows pending
  const afterAcceptNew = acceptValidatedNewRows(rows);
  assert.equal(afterAcceptNew[0].review_decision, "approved");
  assert.equal(afterAcceptNew[1].review_decision, "pending");
  assert.equal(afterAcceptNew[2].review_decision, "pending");
  assert.equal(afterAcceptNew[3].review_decision, "pending");
  assert.equal(afterAcceptNew[4].review_decision, "pending");

  // Link probable_match to existing manual transaction (creates link, ZERO new ledger rows)
  const linkedProbable = linkStatementRowToExisting(afterAcceptNew[1], "tx-manual-1");
  assert.equal(linkedProbable.review_decision, "approved");
  assert.equal(linkedProbable.matched_transaction_id, "tx-manual-1");

  // Skip conflict and balance_failed rows
  const skippedConflict = skipStatementRow(afterAcceptNew[2]);
  const skippedBal = skipStatementRow(afterAcceptNew[3]);
  assert.equal(skippedConflict.review_decision, "skipped");
  assert.equal(skippedBal.review_decision, "skipped");

  // Edit category & narration on error row, clearing validatable error and approving as new
  const editedErr = editStatementRowDetails(afterAcceptNew[4], {
    categoryId: "utilities",
    narration: "Ikeja Electric Prepaid",
    clearErrorFlags: true,
  });
  assert.equal(editedErr.category_id, "utilities");
  assert.equal(editedErr.narration, "Ikeja Electric Prepaid");
  assert.deepEqual(editedErr.validation_flags, []);
  const approvedErr = approveStatementRowAsNew(editedErr);
  assert.equal(approvedErr.match_status, "new");
  assert.equal(approvedErr.review_decision, "approved");

  const resolvedRows = [
    afterAcceptNew[0],
    linkedProbable,
    skippedConflict,
    skippedBal,
    approvedErr,
  ];
  const readyCheck = validateStatementImportForCommit(resolvedRows, {
    balanceCheckStatus: "verified",
  });
  assert.equal(readyCheck.canCommit, true);
  assert.equal(readyCheck.blockers.length, 0);
});

test("#54 atomic batch commit handles timeout replay, idempotency conflict, mid-batch rollback, and scoping", async () => {
  const existingManual = {
    id: "tx-manual-1",
    user_id: "user-1",
    workspace_id: "ws-1",
    account_id: "acc-bank-1",
    type: "Expenditure",
    amount: 3200,
    note: "Bolt ride",
    category_id: "transport",
    transaction_date: "2026-11-14",
    currency_code: "NGN",
    base_currency_code: "NGN",
    exchange_rate: 1,
    base_amount: 3200,
    source: "mobile_app",
    lifecycle: "confirmed",
    revision: 1,
    deleted_at: null,
  };

  const r1 = makeRow({
    id: "row-new-1",
    row_index: 0,
    match_status: "new",
    review_decision: "approved",
    narration: "Chicken Republic",
    amount: 5000,
    amount_minor: 500000,
  });
  const r2 = makeRow({
    id: "row-link-2",
    row_index: 1,
    match_status: "probable_match",
    matched_transaction_id: "tx-manual-1",
    review_decision: "approved",
    narration: "BOLT RIDE",
    amount: 3200,
    amount_minor: 320000,
  });
  const r3 = makeRow({
    id: "row-skip-3",
    row_index: 2,
    match_status: "conflict",
    review_decision: "skipped",
    amount: 9900,
    amount_minor: 990000,
  });

  // 1. Mid-batch failure rolls back atomically with zero created transactions or links
  const rollbackSim = createStatementRpcSimulator({
    imports: [makeImport({ total_rows: 3 })],
    rows: [r1, r2, r3],
    transactions: [existingManual],
  });
  await assert.rejects(
    () =>
      commitStatementImportAtomically({
        balanceCheckStatus: "verified",
        idempotencyKey: "stmt-batch-key-rollback-1",
        importRecord: rollbackSim.importMap.get("imp-1"),
        invokeRpc: (fn, p) => rollbackSim.rpc(fn, p, { mode: "fail_mid_batch" }),
        rows: [r1, r2, r3],
        workspaceId: "ws-1",
      }),
    (err) => err instanceof BackendError,
  );
  assert.equal(rollbackSim.txMap.size, 1); // only existingManual
  assert.equal(rollbackSim.linkMap.size, 0);
  assert.equal(rollbackSim.importMap.get("imp-1").status, "ready_for_review");

  // 2. Timeout after commit retries cleanly with zero duplicate transactions
  const sim = createStatementRpcSimulator({
    imports: [makeImport({ total_rows: 3 })],
    rows: [r1, r2, r3],
    transactions: [existingManual],
  });
  await assert.rejects(
    () =>
      commitStatementImportAtomically({
        balanceCheckStatus: "verified",
        idempotencyKey: "stmt-batch-key-retry-1",
        importRecord: sim.importMap.get("imp-1"),
        invokeRpc: (fn, p) => sim.rpc(fn, p, { mode: "timeout_after_commit" }),
        rows: [r1, r2, r3],
        workspaceId: "ws-1",
      }),
    (err) => err instanceof BackendError && err.code === "NETWORK_UNAVAILABLE",
  );
  assert.equal(sim.txMap.size, 2); // existingManual + 1 new statement_import row (linked row created ZERO new tx!)

  const replayed = await commitStatementImportAtomically({
    balanceCheckStatus: "verified",
    idempotencyKey: "stmt-batch-key-retry-1",
    importRecord: sim.importMap.get("imp-1"),
    invokeRpc: (fn, p) => sim.rpc(fn, p, { mode: "commit" }),
    rows: [r1, r2, r3],
    workspaceId: "ws-1",
  });
  assert.equal(sim.txMap.size, 2);
  assert.equal(replayed.createdCount, 1);
  assert.equal(replayed.linkedCount, 1);
  assert.equal(replayed.skippedCount, 1);
  assert.equal(replayed.replayed, true);
  assert.equal(sim.txMap.get(replayed.createdTransactionIds[0]).source, "statement_import");

  // 3. Reusing same idempotency key after mutating row payload rejects with CONFLICT
  const mutatedRow = { ...r1, narration: "Tampered narration" };
  sim.rowMap.set(r1.id, mutatedRow);
  await assert.rejects(
    () =>
      commitStatementImportAtomically({
        balanceCheckStatus: "verified",
        idempotencyKey: "stmt-batch-key-retry-1",
        importRecord: { ...sim.importMap.get("imp-1"), status: "ready_for_review" },
        invokeRpc: (fn, p) => sim.rpc(fn, p, { mode: "commit" }),
        rows: [mutatedRow, r2, r3],
        workspaceId: "ws-1",
      }),
    (err) => err instanceof BackendError && err.code === "CONFLICT",
  );

  // 4. Rejects cross-workspace / unauthenticated commit
  const unauthSim = createStatementRpcSimulator({
    authenticatedUserId: null,
    imports: [makeImport()],
    rows: [r1],
  });
  await assert.rejects(
    () =>
      commitStatementImportAtomically({
        balanceCheckStatus: "verified",
        idempotencyKey: "stmt-batch-key-unauth-1",
        importRecord: makeImport(),
        invokeRpc: (fn, p) => unauthSim.rpc(fn, p),
        rows: [r1],
        workspaceId: "ws-1",
      }),
    (err) => err instanceof BackendError && err.code === "PERMISSION_DENIED",
  );
  await assert.rejects(
    () =>
      commitStatementImportAtomically({
        balanceCheckStatus: "verified",
        idempotencyKey: "stmt-batch-key-wrong-ws",
        importRecord: makeImport(),
        invokeRpc: (fn, p) => sim.rpc(fn, p),
        rows: [r1],
        workspaceId: "ws-other",
      }),
    (err) => err instanceof BackendError && err.code === "PERMISSION_DENIED",
  );
});

test("#54 whole-import transactional undo deletes ONLY statement_import rows and preserves linked manual entries", async () => {
  const existingManual = {
    id: "tx-manual-1",
    user_id: "user-1",
    workspace_id: "ws-1",
    account_id: "acc-bank-1",
    type: "Expenditure",
    amount: 3200,
    note: "Manual Bolt ride",
    category_id: "transport",
    transaction_date: "2026-11-14",
    currency_code: "NGN",
    base_currency_code: "NGN",
    exchange_rate: 1,
    base_amount: 3200,
    source: "mobile_app",
    lifecycle: "confirmed",
    revision: 1,
    deleted_at: null,
  };
  const r1 = makeRow({
    id: "row-new-1",
    row_index: 0,
    match_status: "new",
    review_decision: "approved",
  });
  const r2 = makeRow({
    id: "row-matched-2",
    row_index: 1,
    match_status: "matched",
    matched_transaction_id: "tx-manual-1",
    review_decision: "approved",
    amount: 3200,
    amount_minor: 320000,
  });

  const sim = createStatementRpcSimulator({
    imports: [makeImport({ total_rows: 2 })],
    rows: [r1, r2],
    transactions: [existingManual],
  });

  const committed = await commitStatementImportAtomically({
    balanceCheckStatus: "verified",
    idempotencyKey: "stmt-commit-for-undo-1",
    importRecord: sim.importMap.get("imp-1"),
    invokeRpc: (fn, p) => sim.rpc(fn, p),
    rows: [r1, r2],
    workspaceId: "ws-1",
  });
  assert.equal(committed.createdCount, 1);
  assert.equal(committed.linkedCount, 1);
  assert.equal(sim.linkMap.size, 2);

  const createdTxId = committed.createdTransactionIds[0];
  assert.equal(sim.txMap.get(createdTxId).source, "statement_import");

  const undone = await undoStatementImportAtomically({
    importId: "imp-1",
    invokeRpc: (fn, p) => sim.rpc(fn, p),
    workspaceId: "ws-1",
  });

  assert.equal(undone.deletedCount, 1);
  assert.equal(undone.preservedLinkedCount, 1);
  assert.equal(undone.importRecord.status, "undone");
  // Created statement_import tx is soft-deleted
  assert.equal(sim.txMap.get(createdTxId).lifecycle, "deleted");
  assert.ok(sim.txMap.get(createdTxId).deleted_at);
  // Pre-existing manual tx is untouched and active
  assert.equal(sim.txMap.get("tx-manual-1").lifecycle, "confirmed");
  assert.equal(sim.txMap.get("tx-manual-1").deleted_at, null);
  assert.equal(sim.txMap.get("tx-manual-1").source, "mobile_app");
  // Reconciliation links for this import are removed
  assert.equal(sim.linkMap.size, 0);
});

test("#55 reconciliation summary scopes unmatched ledger entries strictly inside covered statement interval", () => {
  const statementRows = [
    makeRow({
      id: "sr-1",
      row_index: 0,
      transaction_date: "2026-11-10",
      match_status: "matched",
      matched_transaction_id: "tx-in-matched",
      review_decision: "approved",
      amount: 5000,
      amount_minor: 500000,
    }),
    makeRow({
      id: "sr-2",
      row_index: 1,
      transaction_date: "2026-11-15",
      match_status: "new",
      committed_transaction_id: null,
      matched_transaction_id: null,
      review_decision: "pending",
      amount: 12000,
      amount_minor: 1200000,
    }),
    makeRow({
      id: "sr-3",
      row_index: 2,
      transaction_date: "2026-11-20",
      match_status: "new",
      review_decision: "skipped",
      amount: 900,
      amount_minor: 90000,
    }),
  ];

  const ledgerTransactions = [
    {
      id: "tx-before-period",
      account_id: "acc-bank-1",
      amount: 4000,
      base_amount: 4000,
      currency_code: "NGN",
      base_currency_code: "NGN",
      transaction_date: "2026-11-05", // outside [10..20]
      type: "Expenditure",
      note: "Earlier fuel",
      lifecycle: "confirmed",
      deleted_at: null,
    },
    {
      id: "tx-in-matched",
      account_id: "acc-bank-1",
      amount: 5000,
      base_amount: 5000,
      currency_code: "NGN",
      base_currency_code: "NGN",
      transaction_date: "2026-11-10",
      type: "Expenditure",
      note: "Lunch",
      lifecycle: "confirmed",
      deleted_at: null,
    },
    {
      id: "tx-in-unmatched",
      account_id: "acc-bank-1",
      amount: 2500,
      base_amount: 2500,
      currency_code: "NGN",
      base_currency_code: "NGN",
      transaction_date: "2026-11-18", // inside [10..20], no statement match
      type: "Expenditure",
      note: "Manual cash withdrawal",
      lifecycle: "confirmed",
      deleted_at: null,
    },
    {
      id: "tx-after-period",
      account_id: "acc-bank-1",
      amount: 7000,
      base_amount: 7000,
      currency_code: "NGN",
      base_currency_code: "NGN",
      transaction_date: "2026-11-25", // outside [10..20]
      type: "Expenditure",
      note: "Later dinner",
      lifecycle: "confirmed",
      deleted_at: null,
    },
    {
      id: "tx-other-account",
      account_id: "acc-cash-2",
      amount: 3000,
      base_amount: 3000,
      currency_code: "NGN",
      base_currency_code: "NGN",
      transaction_date: "2026-11-14",
      type: "Expenditure",
      note: "Cash expense",
      lifecycle: "confirmed",
      deleted_at: null,
    },
  ];

  const summary = buildAccountReconciliationSummary({
    accountId: "acc-bank-1",
    ledgerTransactions,
    periodEnd: "2026-11-20",
    periodStart: "2026-11-10",
    reconciliationLinks: [
      {
        account_id: "acc-bank-1",
        import_id: "imp-1",
        import_row_id: "sr-1",
        link_status: "matched",
        transaction_id: "tx-in-matched",
      },
    ],
    statementRows,
  });

  assert.equal(summary.matchedCount, 1);
  assert.deepEqual(
    summary.unmatchedStatementRows.map((r) => r.id),
    ["sr-2"],
  );
  assert.deepEqual(
    summary.skippedStatementRows.map((r) => r.id),
    ["sr-3"],
  );
  assert.deepEqual(
    summary.unmatchedLedgerTransactions.map((tx) => tx.id),
    ["tx-in-unmatched"],
  );
  assert.equal(summary.outsidePeriodExcludedCount, 2);
});

test("#56 transfer hints pair equal-amount opposite-direction entries across owned accounts within +-2 days without corrupting totals", () => {
  const entries = [
    {
      id: "tx-out-1",
      accountId: "acc-gtb",
      amount: 150000,
      amountMinor: 15000000,
      currencyCode: "NGN",
      transactionDate: "2026-11-10",
      type: "Expenditure",
      narration: "NIP TRANSFER TO SAVINGS",
    },
    {
      id: "tx-in-1",
      accountId: "acc-kuda",
      amount: 150000,
      amountMinor: 15000000,
      currencyCode: "NGN",
      transactionDate: "2026-11-12", // +2 days -> matches!
      type: "Revenue",
      narration: "INFLOW FROM GTB",
    },
    {
      id: "tx-same-acc",
      accountId: "acc-gtb",
      amount: 150000,
      amountMinor: 15000000,
      currencyCode: "NGN",
      transactionDate: "2026-11-10",
      type: "Revenue",
      narration: "Reversal on same account",
    },
    {
      id: "tx-too-far-out",
      accountId: "acc-gtb",
      amount: 20000,
      amountMinor: 2000000,
      currencyCode: "NGN",
      transactionDate: "2026-11-01",
      type: "Expenditure",
      narration: "Transfer out",
    },
    {
      id: "tx-too-far-in",
      accountId: "acc-kuda",
      amount: 20000,
      amountMinor: 2000000,
      currencyCode: "NGN",
      transactionDate: "2026-11-05", // 4 days apart -> excluded
      type: "Revenue",
      narration: "Transfer in",
    },
  ];

  const hints = detectTransferHints(entries);
  assert.equal(hints.length, 1);
  assert.equal(hints[0].reviewOnly, true);
  assert.equal(hints[0].outflowEntry.id, "tx-out-1");
  assert.equal(hints[0].inflowEntry.id, "tx-in-1");
  assert.equal(hints[0].daysApart, 2);
  assert.equal(hints[0].amountMinor, 15000000);

  // Confirm spend/income totals from analytics remain uncorrupted
  const ledgerSummary = calcMonthSummary([
    {
      amount: 150000,
      base_amount: 150000,
      base_currency_code: "NGN",
      currency_code: "NGN",
      deleted_at: null,
      lifecycle: "confirmed",
      type: "Expenditure",
    },
    {
      amount: 150000,
      base_amount: 150000,
      base_currency_code: "NGN",
      currency_code: "NGN",
      deleted_at: null,
      lifecycle: "confirmed",
      type: "Revenue",
    },
  ]);
  assert.equal(ledgerSummary.totalExpenditure, 150000);
  assert.equal(ledgerSummary.totalRevenue, 150000);
  assert.equal(ledgerSummary.remaining, 0);
});

test("forward migration defines secure atomic commit_statement_import and undo_statement_import RPCs", async () => {
  const sql = await readFile(
    new URL(
      "../../supabase/migrations/20261207001600_statement_import_commit_undo.sql",
      import.meta.url,
    ),
    "utf8",
  );

  assert.match(sql, /create or replace function public\.commit_statement_import\(/i);
  assert.match(sql, /create or replace function public\.undo_statement_import\(/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /public\.is_workspace_member\(/i);
  assert.match(sql, /public\.mutate_transaction\(/i);
  assert.match(sql, /'statement_import'/i);
  assert.match(
    sql,
    /grant execute on function public\.commit_statement_import\([^)]*\)\s+to authenticated;/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.undo_statement_import\([^)]*\)\s+to authenticated;/i,
  );
  assert.doesNotMatch(sql, /^grant[^;]*\bto\s+(anon|public)\b/im);
});
