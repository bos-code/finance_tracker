import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  fromMinorUnits,
  multiplyByExchangeRate,
  subtractAmountsExact,
  sumAmountsExact,
  toMinorUnits,
} from "../../src/utils/money.ts";
import {
  assessPeriodCacheCompleteness,
  calcCategoryBreakdown,
  calcDailyTotals,
  calcMonthSummary,
  fetchAllTransactionPages,
  partitionTransactionsForReporting,
} from "../../src/features/transactions/analytics.ts";
import { validateExchangeRate } from "../../src/utils/validators.ts";

test("exact decimal arithmetic eliminates IEEE-754 drift like 0.1 + 0.2", () => {
  assert.equal(toMinorUnits(1234.56), 123456);
  assert.equal(toMinorUnits(1.005), 101);
  assert.equal(toMinorUnits(-1.005), -101);
  assert.equal(fromMinorUnits(123456), 1234.56);
  assert.equal(sumAmountsExact([0.1, 0.2]), 0.3);
  assert.equal(sumAmountsExact([0.1, 0.2, 19.99]), 20.29);
  assert.equal(subtractAmountsExact(0.3, 0.1), 0.2);
  assert.equal(multiplyByExchangeRate(19.99, 1550.25), 30989.5);
  assert.equal(multiplyByExchangeRate(0.1, 3), 0.3);
});

test("analytics summaries, daily totals, and category breakdowns avoid float drift", () => {
  const rows = [
    {
      account_id: "acc-1",
      amount: 0.1,
      base_amount: 0.1,
      base_currency_code: "USD",
      category_id: "salary",
      created_at: "2026-12-01T09:00:00.000Z",
      currency_code: "USD",
      deleted_at: null,
      exchange_rate: 1,
      id: "tx-1",
      idempotency_key: null,
      lifecycle: "confirmed",
      note: "A",
      revision: 1,
      source: "mobile_app",
      sync_state: "synced",
      transaction_date: "2026-12-01",
      type: "Revenue",
      updated_at: "2026-12-01T09:00:00.000Z",
      user_id: "u1",
      workspace_id: "w1",
    },
    {
      account_id: "acc-1",
      amount: 0.2,
      base_amount: 0.2,
      base_currency_code: "USD",
      category_id: "salary",
      created_at: "2026-12-01T10:00:00.000Z",
      currency_code: "USD",
      deleted_at: null,
      exchange_rate: 1,
      id: "tx-2",
      idempotency_key: null,
      lifecycle: "confirmed",
      note: "B",
      revision: 1,
      source: "mobile_app",
      sync_state: "synced",
      transaction_date: "2026-12-01",
      type: "Revenue",
      updated_at: "2026-12-01T10:00:00.000Z",
      user_id: "u1",
      workspace_id: "w1",
    },
    {
      account_id: "acc-1",
      amount: 0.1,
      base_amount: 0.1,
      base_currency_code: "USD",
      category_id: "eat",
      created_at: "2026-12-01T11:00:00.000Z",
      currency_code: "USD",
      deleted_at: null,
      exchange_rate: 1,
      id: "tx-3",
      idempotency_key: null,
      lifecycle: "confirmed",
      note: "C",
      revision: 1,
      source: "mobile_app",
      sync_state: "synced",
      transaction_date: "2026-12-01",
      type: "Expenditure",
      updated_at: "2026-12-01T11:00:00.000Z",
      user_id: "u1",
      workspace_id: "w1",
    },
    {
      account_id: "acc-1",
      amount: 0.2,
      base_amount: 0.2,
      base_currency_code: "USD",
      category_id: "eat",
      created_at: "2026-12-01T12:00:00.000Z",
      currency_code: "USD",
      deleted_at: null,
      exchange_rate: 1,
      id: "tx-4",
      idempotency_key: null,
      lifecycle: "confirmed",
      note: "D",
      revision: 1,
      source: "mobile_app",
      sync_state: "synced",
      transaction_date: "2026-12-01",
      type: "Expenditure",
      updated_at: "2026-12-01T12:00:00.000Z",
      user_id: "u1",
      workspace_id: "w1",
    },
  ];

  const summary = calcMonthSummary(rows);
  assert.equal(summary.totalRevenue, 0.3);
  assert.equal(summary.totalExpenditure, 0.3);
  assert.equal(summary.remaining, 0);

  const daily = calcDailyTotals(rows);
  assert.equal(daily["2026-12-01"].revenue, 0.3);
  assert.equal(daily["2026-12-01"].expenditure, 0.3);

  const breakdown = calcCategoryBreakdown(rows, "Expenditure");
  assert.equal(breakdown[0].total, 0.3);
  assert.equal(breakdown[0].percentage, 100);
});

test("partitionTransactionsForReporting excludes deleted, unsynced, and mismatched base currencies", () => {
  const rows = [
    {
      id: "1",
      type: "Revenue",
      amount: 100,
      base_amount: 100,
      base_currency_code: "NGN",
      currency_code: "NGN",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "synced",
    },
    {
      id: "2",
      type: "Expenditure",
      amount: 40,
      base_amount: 40,
      base_currency_code: "NGN",
      currency_code: "NGN",
      lifecycle: "deleted",
      deleted_at: "2026-12-01T00:00:00.000Z",
      sync_state: "synced",
    },
    {
      id: "3",
      type: "Expenditure",
      amount: 10,
      base_amount: 10,
      base_currency_code: "USD",
      currency_code: "USD",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "synced",
    },
    {
      id: "4",
      type: "Expenditure",
      amount: 15,
      base_amount: 15,
      base_currency_code: "EUR",
      currency_code: "EUR",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "synced",
    },
    {
      id: "5",
      type: "Expenditure",
      amount: 20,
      base_amount: 20,
      base_currency_code: "USD",
      currency_code: "USD",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "synced",
    },
    {
      id: "6",
      type: "Expenditure",
      amount: 25,
      base_amount: 25,
      base_currency_code: "NGN",
      currency_code: "NGN",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "queued",
    },
    {
      id: "7",
      type: "Expenditure",
      amount: 30,
      base_amount: 30,
      base_currency_code: "NGN",
      currency_code: "NGN",
      lifecycle: "confirmed",
      deleted_at: null,
      sync_state: "failed",
    },
    {
      id: "8",
      type: "Expenditure",
      amount: 12,
      base_amount: 12,
      base_currency_code: "NGN",
      currency_code: "NGN",
      lifecycle: "confirmed",
      deleted_at: "2026-12-01T12:00:00.000Z",
      sync_state: "synced",
    },
  ];

  const report = partitionTransactionsForReporting(rows, "NGN");
  assert.equal(report.confirmed.length, 1);
  assert.equal(report.confirmed[0].id, "1");
  assert.equal(report.excludedCurrencyCount, 3);
  assert.deepEqual(report.excludedCurrencies, ["EUR", "USD"]);
  assert.equal(report.unsyncedLocalCount, 2);
  assert.equal(calcMonthSummary(report.confirmed).remaining, 100);
});

test("validateExchangeRate rejects rate 1 or missing rate for cross-currency entries", () => {
  assert.deepEqual(
    validateExchangeRate({
      baseCurrencyCode: "NGN",
      currencyCode: "NGN",
      exchangeRate: 1,
    }),
    { ok: true, value: 1 },
  );

  for (const badRate of [null, undefined, "", " ", 0, -5, 1, "1", "1.00", "abc"]) {
    const result = validateExchangeRate({
      baseCurrencyCode: "NGN",
      currencyCode: "USD",
      exchangeRate: badRate,
    });
    assert.equal(result.ok, false, `Expected ${String(badRate)} to be rejected`);
  }

  const valid = validateExchangeRate({
    baseCurrencyCode: "NGN",
    currencyCode: "USD",
    exchangeRate: "1,550.25",
  });
  assert.deepEqual(valid, { ok: true, value: 1550.25 });
});

test("assessPeriodCacheCompleteness distinguishes cached empty month from uncached offline month", () => {
  const emptyCachedOffline = assessPeriodCacheCompleteness({
    cachedTransactions: [],
    isOnline: false,
  });
  assert.equal(emptyCachedOffline.isCacheComplete, true);
  assert.equal(emptyCachedOffline.isEmpty, true);
  assert.equal(emptyCachedOffline.isOfflineIncomplete, false);

  const uncachedOffline = assessPeriodCacheCompleteness({
    cachedTransactions: null,
    isOnline: false,
  });
  assert.equal(uncachedOffline.isCacheComplete, false);
  assert.equal(uncachedOffline.isEmpty, false);
  assert.equal(uncachedOffline.isOfflineIncomplete, true);

  const localOnlyOffline = assessPeriodCacheCompleteness({
    cachedTransactions: [{ id: "local_1", sync_state: "queued" }],
    hasServerSnapshot: false,
    isOnline: false,
  });
  assert.equal(localOnlyOffline.isCacheComplete, false);
  assert.equal(localOnlyOffline.isOfflineIncomplete, true);
});

test("fetchAllTransactionPages paginates cleanly across multiple range batches", async () => {
  const ranges = [];
  const totalRows = 1120;
  const dataset = Array.from({ length: totalRows }, (_, index) => ({
    id: `tx-${index + 1}`,
  }));

  const rows = await fetchAllTransactionPages(
    async (from, to) => {
      ranges.push([from, to]);
      return dataset.slice(from, to + 1);
    },
    500,
  );

  assert.equal(rows.length, 1120);
  assert.deepEqual(ranges, [
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
});

test("home screen labels net movement honestly and transaction service paginates", async () => {
  const homeSource = await readFile(
    new URL("../../src/screens/dashboard/home-screen.tsx", import.meta.url),
    "utf8",
  );
  assert.match(homeSource, /Net movement/i);
  assert.match(homeSource, /Income minus outflow/);
  assert.doesNotMatch(homeSource, /NET POSITION/i);
  assert.doesNotMatch(homeSource, /exchange_rate:\s*1\b/);

  const txServiceSource = await readFile(
    new URL("../../src/services/supabase/transaction-service.ts", import.meta.url),
    "utf8",
  );
  assert.match(txServiceSource, /\.range\(/);
});
