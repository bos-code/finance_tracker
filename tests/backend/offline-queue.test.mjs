import assert from "node:assert/strict";
import test from "node:test";

import {
  applyTransactionQueueScope,
  assertFrozenPayloadUnchanged,
  atomicQueueAndCacheWrite,
  enqueuePendingOperation,
  formatLastSyncedAt,
  freezeOperationForDispatch,
  isOperationDue,
  migratePendingOpRecord,
  nextRetryTime,
  recoverAtomicWriteJournal,
  remapPendingTransactionId,
  resolveConflictOpAcceptServer,
  resolveConflictOpKeepLocal,
  stablePayloadHash,
} from "../../src/features/transactions/offline-queue.ts";

function base(operation, id, createdAt = 1) {
  return {
    createdAt,
    id,
    idempotencyKey: `transaction:${operation}:${id}`.padEnd(16, "0"),
    lastAttemptAt: null,
    lastError: null,
    nextRetryAt: 0,
    retryCount: 0,
    status: "queued",
    updatedAt: createdAt,
    userId: "user-1",
  };
}

function create(id = "create-1", tempId = "local-1") {
  return {
    ...base("create", id),
    opType: "create",
    payload: {
      data: {
        account_id: "account-1",
        amount: 25,
        base_currency_code: "USD",
        category_id: "food",
        currency_code: "USD",
        exchange_rate: 1,
        note: "Lunch",
        transaction_date: "2026-08-03",
        type: "Expenditure",
        user_id: "user-1",
        workspace_id: "workspace-1",
      },
      source: "mobile_app",
      tempId,
    },
  };
}

function update(id = "update-1", transactionId = "local-1", data = {}) {
  return {
    ...base("update", id, 2),
    opType: "update",
    payload: {
      data,
      expectedRevision: 1,
      transactionDate: "2026-08-03",
      transactionId,
      workspaceId: "workspace-1",
    },
  };
}

function remove(id = "delete-1", transactionId = "local-1") {
  return {
    ...base("delete", id, 3),
    opType: "delete",
    payload: {
      expectedRevision: 1,
      transactionDate: "2026-08-03",
      transactionId,
      workspaceId: "workspace-1",
    },
  };
}

test("an edit to a local create is compacted into the create payload", () => {
  const queue = enqueuePendingOperation(
    [create()],
    update("update-1", "local-1", { amount: 30, note: "Lunch with Sam" }),
  );

  assert.equal(queue.length, 1);
  assert.equal(queue[0].opType, "create");
  assert.equal(queue[0].payload.data.amount, 30);
  assert.equal(queue[0].payload.data.note, "Lunch with Sam");
});

test("deleting an unsynced create removes its entire local mutation chain", () => {
  const edited = enqueuePendingOperation(
    [create()],
    update("update-1", "local-1", { amount: 30 }),
  );
  assert.deepEqual(enqueuePendingOperation(edited, remove()), []);
});

test("repeated updates merge fields and keep the newest idempotency key", () => {
  const first = update("update-1", "server-1", { amount: 30 });
  const second = update("update-2", "server-1", { note: "Corrected" });
  const queue = enqueuePendingOperation([first], second);

  assert.equal(queue.length, 1);
  assert.equal(queue[0].idempotencyKey, second.idempotencyKey);
  assert.deepEqual(queue[0].payload.data, {
    amount: 30,
    note: "Corrected",
  });
});

test("delete supersedes queued updates for the same server transaction", () => {
  const queue = enqueuePendingOperation(
    [update("update-1", "server-1", { note: "Draft" })],
    remove("delete-1", "server-1"),
  );
  assert.deepEqual(queue.map((operation) => operation.opType), ["delete"]);
});

test("server IDs remap dependent operations without touching the create", () => {
  const queue = remapPendingTransactionId(
    [
      create(),
      { ...update(), status: "syncing" },
      remove(),
    ],
    "local-1",
    "server-1",
  );

  assert.equal(queue[0].payload.tempId, "local-1");
  assert.equal(queue[1].payload.transactionId, "server-1");
  assert.equal(queue[2].payload.transactionId, "server-1");
});

test("Stage 2 operations receive Stage 3 scope without changing identity", () => {
  const legacyCreate = create();
  delete legacyCreate.payload.data.account_id;
  delete legacyCreate.payload.data.base_currency_code;
  delete legacyCreate.payload.data.currency_code;
  delete legacyCreate.payload.data.exchange_rate;
  delete legacyCreate.payload.data.workspace_id;

  const scopedCreate = applyTransactionQueueScope(legacyCreate, {
    accountId: "account-3",
    currencyCode: "NGN",
    workspaceId: "workspace-3",
  });
  assert.equal(scopedCreate.idempotencyKey, legacyCreate.idempotencyKey);
  assert.equal(scopedCreate.payload.data.account_id, "account-3");
  assert.equal(scopedCreate.payload.data.workspace_id, "workspace-3");
  assert.equal(scopedCreate.payload.data.currency_code, "NGN");
  assert.equal(scopedCreate.payload.data.base_currency_code, "NGN");
  assert.equal(scopedCreate.payload.data.exchange_rate, 1);

  const legacyUpdate = update("update-legacy", "server-1", { amount: 50 });
  legacyUpdate.payload.workspaceId = "";
  const scopedUpdate = applyTransactionQueueScope(legacyUpdate, {
    accountId: "account-3",
    currencyCode: "NGN",
    workspaceId: "workspace-3",
  });
  assert.equal(scopedUpdate.payload.workspaceId, "workspace-3");
});

test("retry delay grows exponentially and caps at five minutes", () => {
  assert.equal(nextRetryTime(1, 1_000), 3_000);
  assert.equal(nextRetryTime(2, 1_000), 5_000);
  assert.equal(nextRetryTime(30, 1_000), 301_000);
});

test("conflicts never auto-retry while due failures can be forced", () => {
  const failed = { ...update(), nextRetryAt: 5_000, status: "failed" };
  const conflict = { ...failed, status: "conflict" };
  assert.equal(isOperationDue(failed, 1_000), false);
  assert.equal(isOperationDue(failed, 1_000, true), true);
  assert.equal(isOperationDue(conflict, 10_000, true), false);
});

test("freezing an in-flight operation preserves payload and key across retries and blocks tampering", () => {
  const op = create("op_1", "tmp-1");
  const frozen = freezeOperationForDispatch(op, 2_000);

  assert.equal(frozen.schemaVersion, 2);
  assert.equal(frozen.status, "syncing");
  assert.equal(frozen.dispatchedAt, 2_000);
  assert.equal(frozen.lastAttemptAt, 2_000);
  assert.equal(frozen.dispatchedPayloadHash, stablePayloadHash(op.payload));

  // Simulated timeout -> failed -> retry keeps exact frozen payload and key.
  const failedRetry = {
    ...frozen,
    nextRetryAt: 4_000,
    retryCount: 1,
    status: "failed",
  };
  const reFrozen = freezeOperationForDispatch(failedRetry, 5_000);
  assert.equal(reFrozen.dispatchedAt, 2_000);
  assert.equal(reFrozen.dispatchedPayloadHash, frozen.dispatchedPayloadHash);
  assert.equal(reFrozen.idempotencyKey, op.idempotencyKey);
  assert.doesNotThrow(() => assertFrozenPayloadUnchanged(frozen, reFrozen));

  // Subsequent local edit or re-scope must not mutate a frozen operation.
  const afterEdit = enqueuePendingOperation(
    [failedRetry],
    update("update-after-freeze", "tmp-1", { amount: 999 }),
  );
  assert.equal(afterEdit.length, 2);
  assert.equal(afterEdit[0].payload.data.amount, 25);

  const afterScope = applyTransactionQueueScope(failedRetry, {
    accountId: "different-account",
    currencyCode: "NGN",
    workspaceId: "different-workspace",
  });
  assert.deepEqual(afterScope.payload, failedRetry.payload);

  // Mutating payload or idempotencyKey before dispatch throws.
  const mutatedPayload = {
    ...frozen,
    payload: { ...frozen.payload, data: { ...frozen.payload.data, amount: 9999 } },
  };
  assert.throws(
    () => assertFrozenPayloadUnchanged(frozen, mutatedPayload),
    /frozen/i,
  );

  const mutatedKey = {
    ...frozen,
    idempotencyKey: "transaction:create:mutated",
  };
  assert.throws(
    () => assertFrozenPayloadUnchanged(frozen, mutatedKey),
    /frozen/i,
  );
});

test("legacy v1 pending operations migrate cleanly without dropping queued edits or keys", () => {
  const migratedDelete = migratePendingOpRecord({
    id: "op_legacy",
    idempotencyKey: "k1",
    opType: "delete",
    payload: { transactionId: "tx-1", expectedRevision: 2 },
    retryCount: 1,
    status: "failed",
    userId: "u1",
  });
  assert.ok(migratedDelete);
  assert.equal(migratedDelete.schemaVersion, 2);
  assert.equal(migratedDelete.idempotencyKey, "k1");
  assert.equal(migratedDelete.status, "failed");
  assert.equal(migratedDelete.retryCount, 1);
  assert.equal(migratedDelete.dispatchedPayloadHash, null);
  assert.equal(migratedDelete.dispatchedAt, null);
  assert.equal(migratedDelete.payload.expectedRevision, 2);

  const migratedCreate = migratePendingOpRecord({
    id: "op_legacy_create",
    idempotencyKey: "transaction:create:legacy12345",
    opType: "create",
    payload: {
      amount: 42,
      category_id: "eat",
      transaction_date: "2026-11-05",
      type: "Expenditure",
      user_id: "u1",
    },
    status: "queued",
  });
  assert.ok(migratedCreate);
  assert.equal(migratedCreate.schemaVersion, 2);
  assert.equal(migratedCreate.userId, "u1");
  assert.equal(migratedCreate.payload.data.amount, 42);
  assert.equal(migratedCreate.payload.tempId, "op_legacy_create");
  assert.equal(migratedCreate.dispatchedPayloadHash, null);
});

test("atomic queue and cache write rolls back both keys when either write fails", async () => {
  const backing = new Map([
    ["queue", '[{"id":"existing"}]'],
    ["cache", '[{"id":"tx-existing"}]'],
  ]);

  let failOnKey = "cache";
  const storage = {
    async getItem(key) {
      return backing.has(key) ? backing.get(key) : null;
    },
    async setItem(key, value) {
      if (key === failOnKey) {
        throw new Error("Simulated disk full failure");
      }
      backing.set(key, value);
    },
    async removeItem(key) {
      backing.delete(key);
    },
  };

  await assert.rejects(
    () =>
      atomicQueueAndCacheWrite(storage, {
        journalKey: "journal",
        writes: [
          { key: "queue", value: '[{"id":"existing"},{"id":"new"}]' },
          { key: "cache", value: '[{"id":"tx-existing"},{"id":"tx-new"}]' },
        ],
      }),
    /Simulated disk full failure/,
  );

  // Both queue and cache must be restored to their exact pre-write state.
  assert.equal(backing.get("queue"), '[{"id":"existing"}]');
  assert.equal(backing.get("cache"), '[{"id":"tx-existing"}]');
  assert.equal(backing.has("journal"), false);

  // Also test when queue didn't exist before and cache write fails -> queue removed.
  backing.delete("queue");
  failOnKey = "cache";
  await assert.rejects(
    () =>
      atomicQueueAndCacheWrite(storage, {
        journalKey: "journal",
        writes: [
          { key: "queue", value: '[{"id":"new"}]' },
          { key: "cache", value: '[{"id":"tx-new"}]' },
        ],
      }),
    /Simulated disk full failure/,
  );
  assert.equal(backing.has("queue"), false);
  assert.equal(backing.get("cache"), '[{"id":"tx-existing"}]');

  // Recovering an interrupted partial-write journal rolls back cleanly.
  backing.set(
    "journal",
    JSON.stringify({
      entries: [
        { key: "queue", nextValue: '[{"id":"new"}]', previousValue: null },
        {
          key: "cache",
          nextValue: '[{"id":"tx-new"}]',
          previousValue: '[{"id":"tx-existing"}]',
        },
      ],
      startedAt: 1000,
    }),
  );
  backing.set("queue", '[{"id":"new"}]'); // crash happened before cache write
  const recovered = await recoverAtomicWriteJournal(storage, "journal");
  assert.equal(recovered, true);
  assert.equal(backing.has("queue"), false);
  assert.equal(backing.get("cache"), '[{"id":"tx-existing"}]');
  assert.equal(backing.has("journal"), false);
});

test("conflict resolution helpers re-queue keepLocal with fresh key/revision and remove acceptServer", () => {
  const conflicted = {
    ...update("op-conflict", "tx-server-1", { amount: 75, note: "Updated note" }),
    conflictDetail: {
      detectedAt: 5_000,
      localSummary: "Amount 75 · Updated note",
      serverTransaction: {
        account_id: "account-1",
        amount: 60,
        base_amount: 60,
        base_currency_code: "USD",
        category_id: "food",
        created_at: "2026-08-03T10:00:00.000Z",
        currency_code: "USD",
        deleted_at: null,
        exchange_rate: 1,
        id: "tx-server-1",
        idempotency_key: "server-key",
        lifecycle: "confirmed",
        note: "Server note",
        revision: 4,
        source: "telegram",
        transaction_date: "2026-08-03",
        type: "Expenditure",
        updated_at: "2026-08-03T11:00:00.000Z",
        user_id: "user-1",
        workspace_id: "workspace-1",
      },
    },
    dispatchedAt: 4_000,
    dispatchedPayloadHash: "abcd1234",
    lastError: {
      at: 5_000,
      code: "CONFLICT",
      message: "Revision conflict",
    },
    retryCount: 2,
    schemaVersion: 2,
    status: "conflict",
  };

  const reQueued = resolveConflictOpKeepLocal(conflicted, {
    newIdempotencyKey: "transaction:update:fresh99999",
    now: 6_000,
  });
  assert.equal(reQueued.status, "queued");
  assert.equal(reQueued.idempotencyKey, "transaction:update:fresh99999");
  assert.equal(reQueued.payload.expectedRevision, 4);
  assert.equal(reQueued.dispatchedPayloadHash, null);
  assert.equal(reQueued.dispatchedAt, null);
  assert.equal(reQueued.conflictDetail, null);
  assert.equal(reQueued.retryCount, 0);
  assert.equal(reQueued.lastError, null);
  assert.equal(reQueued.updatedAt, 6_000);

  const remaining = resolveConflictOpAcceptServer(
    [conflicted, create("op-other", "local-2")],
    "op-conflict",
  );
  assert.deepEqual(
    remaining.map((op) => op.id),
    ["op-other"],
  );
});

test("formatLastSyncedAt formats null, recent, and older timestamps clearly", () => {
  assert.equal(formatLastSyncedAt(null, 100_000), "Not synced yet");
  assert.equal(formatLastSyncedAt(95_000, 100_000), "Just now");
  assert.equal(formatLastSyncedAt(100_000 - 5 * 60_000, 100_000), "5m ago");
  const older = formatLastSyncedAt(
    Date.UTC(2026, 7, 1, 10, 0),
    Date.UTC(2026, 7, 3, 12, 0),
  );
  assert.ok(older.length > 0 && older !== "Not synced yet");
});
