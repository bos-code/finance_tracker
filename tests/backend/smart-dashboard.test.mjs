import assert from "node:assert/strict";
import test from "node:test";

import { buildSmartDashboardMetrics } from "../../src/features/transactions/smart-dashboard.ts";

function makeTx(overrides = {}) {
  return {
    account_id: "acc-1",
    amount: 100,
    base_amount: overrides.base_amount ?? overrides.amount ?? 100,
    base_currency_code: "USD",
    category_id: "eat",
    created_at: "2026-12-01T10:00:00.000Z",
    currency_code: "USD",
    deleted_at: null,
    exchange_rate: 1,
    id: crypto.randomUUID(),
    idempotency_key: null,
    lifecycle: "confirmed",
    note: "Corner Cafe",
    revision: 1,
    source: "mobile_app",
    sync_state: "synced",
    transaction_date: "2026-12-05",
    type: "Expenditure",
    updated_at: "2026-12-01T10:00:00.000Z",
    user_id: "user-1",
    workspace_id: "ws-1",
    ...overrides,
  };
}

test("60-66 scope: excludes unconfirmed, deleted, unsynced, and wrong-base-currency records", () => {
  const rows = [
    makeTx({ id: "ok-rev", type: "Revenue", amount: 500, base_amount: 500, category_id: "salary", note: "Payroll", transaction_date: "2026-12-02" }),
    makeTx({ id: "ok-exp", type: "Expenditure", amount: 120, base_amount: 120, category_id: "eat", note: "Bistro", transaction_date: "2026-12-03" }),
    makeTx({ id: "ok-fx", type: "Expenditure", amount: 10, base_amount: 30, currency_code: "EUR", exchange_rate: 3, category_id: "eat", note: "Bistro", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-draft", lifecycle: "draft", amount: 999, note: "Draft meal", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-pending", lifecycle: "pending_confirmation", amount: 888, note: "Pending", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-review", lifecycle: "needs_review", amount: 777, note: "Review", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-reversed", lifecycle: "reversed", amount: 666, note: "Reversed", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-deleted-at", deleted_at: "2026-12-05T00:00:00.000Z", amount: 555, note: "Deleted", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-unsynced", sync_state: "queued", amount: 444, note: "Offline", transaction_date: "2026-12-04" }),
    makeTx({ id: "bad-currency", base_currency_code: "NGN", currency_code: "NGN", amount: 333, base_amount: 333, note: "Foreign base", transaction_date: "2026-12-04" }),
  ];

  const result = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    openingBalance: null,
    periodMonth: 12,
    periodYear: 2026,
    transactions: rows,
  });

  assert.equal(result.scope.confirmedCount, 3);
  assert.equal(result.scope.unconfirmedExcludedCount, 4);
  assert.equal(result.scope.unsyncedLocalCount, 1);
  assert.equal(result.scope.excludedCurrencyCount, 1);
  assert.deepEqual(result.scope.excludedCurrencies, ["NGN"]);
  assert.equal(result.incomeVsSpendTrend.current.income, 500);
  assert.equal(result.incomeVsSpendTrend.current.spend, 150);
});

test("60: category MoM compares matching day-range in partial month, full month in closed month, and returns null deltaPercent on zero baseline", () => {
  const transactions = [
    // Current partial month: Dec 2026 (now = Dec 10)
    makeTx({ category_id: "eat", amount: 0.1, base_amount: 0.1, transaction_date: "2026-12-02" }),
    makeTx({ category_id: "eat", amount: 0.2, base_amount: 0.2, transaction_date: "2026-12-08" }),
    makeTx({ category_id: "eat", amount: 50, base_amount: 50, transaction_date: "2026-12-09" }),
    makeTx({ category_id: "transport", amount: 40, base_amount: 40, transaction_date: "2026-12-05" }),
    // Prior month: Nov 2026 — day 4 is inside 1..10, day 25 is outside 1..10!
    makeTx({ category_id: "eat", amount: 25.15, base_amount: 25.15, transaction_date: "2026-11-04" }),
    makeTx({ category_id: "eat", amount: 900, base_amount: 900, transaction_date: "2026-11-25" }),
  ];

  const partial = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(partial.categoryMoM.isPartialMonth, true);
  assert.equal(partial.categoryMoM.comparableEndDay, 10);

  const eat = partial.categoryMoM.items.find((item) => item.categoryId === "eat");
  assert.ok(eat);
  assert.equal(eat.current, 50.3);
  assert.equal(eat.previous, 25.15);
  assert.equal(eat.delta, 25.15);
  assert.equal(eat.deltaPercent, 100);
  assert.equal(eat.direction, "up");

  const transport = partial.categoryMoM.items.find((item) => item.categoryId === "transport");
  assert.ok(transport);
  assert.equal(transport.current, 40);
  assert.equal(transport.previous, 0);
  assert.equal(transport.delta, 40);
  assert.equal(transport.deltaPercent, null);
  assert.equal(transport.direction, "new");

  // Closed month: Nov 2026 viewed from Dec 10 includes Nov 25!
  const closed = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 11,
    periodYear: 2026,
    transactions,
  });

  assert.equal(closed.categoryMoM.isPartialMonth, false);
  const novEat = closed.categoryMoM.items.find((item) => item.categoryId === "eat");
  assert.ok(novEat);
  assert.equal(novEat.current, 925.15);
});

test("61: top merchants normalize descriptions deterministically and mark ambiguous labels", () => {
  const transactions = [
    makeTx({ note: "POS UBER *TRIP #104", amount: 18.5, transaction_date: "2026-12-01" }),
    makeTx({ note: "uber *trip #882", amount: 21.5, transaction_date: "2026-12-04" }),
    makeTx({ merchant: "Shoprite Ikeja #04", note: "Groceries", amount: 120, transaction_date: "2026-12-05" }),
    makeTx({ note: "   ", amount: 15, transaction_date: "2026-12-06" }),
    makeTx({ note: "Misc", amount: 10, transaction_date: "2026-12-07" }),
  ];

  const metrics = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(metrics.topMerchants[0].label, "Shoprite Ikeja");
  assert.equal(metrics.topMerchants[0].totalAmount, 120);
  assert.equal(metrics.topMerchants[0].count, 1);
  assert.equal(metrics.topMerchants[0].isAmbiguous, false);

  const uber = metrics.topMerchants.find((m) => m.normalizedKey === "uber trip");
  assert.ok(uber);
  assert.equal(uber.totalAmount, 40);
  assert.equal(uber.count, 2);
  assert.equal(uber.averageAmount, 20);
  assert.equal(uber.rawVariants.length, 2);
  assert.equal(uber.isAmbiguous, false);

  const unlabeled = metrics.topMerchants.find((m) => m.normalizedKey === "__unlabeled__");
  assert.ok(unlabeled);
  assert.equal(unlabeled.isAmbiguous, true);

  const misc = metrics.topMerchants.find((m) => m.normalizedKey === "misc");
  assert.ok(misc);
  assert.equal(misc.isAmbiguous, true);
});

test("62: recurring payment detection identifies regular cadences with tolerance and rejects irregular/unlabeled items", () => {
  const transactions = [
    // Monthly Netflix
    makeTx({ note: "NETFLIX.COM *A11", category_id: "entertainment", amount: 15.99, transaction_date: "2026-10-15" }),
    makeTx({ note: "Netflix.com *B22", category_id: "entertainment", amount: 15.99, transaction_date: "2026-11-15" }),
    makeTx({ note: "Netflix.com", category_id: "entertainment", amount: 15.99, transaction_date: "2026-12-15" }),
    // Weekly gym/trainer
    makeTx({ note: "City Gym", category_id: "health", amount: 25, transaction_date: "2026-11-17" }),
    makeTx({ note: "City Gym", category_id: "health", amount: 25, transaction_date: "2026-11-24" }),
    makeTx({ note: "City Gym", category_id: "health", amount: 26, transaction_date: "2026-12-01" }),
    // Erratic amounts — should NOT be flagged as recurring
    makeTx({ note: "Random Mall", category_id: "shopping", amount: 10, transaction_date: "2026-10-01" }),
    makeTx({ note: "Random Mall", category_id: "shopping", amount: 250, transaction_date: "2026-11-01" }),
    makeTx({ note: "Random Mall", category_id: "shopping", amount: 12, transaction_date: "2026-12-01" }),
    // Unlabeled — should NOT be grouped into recurring
    makeTx({ note: "", category_id: "eat", amount: 20, transaction_date: "2026-10-10" }),
    makeTx({ note: "", category_id: "eat", amount: 20, transaction_date: "2026-11-10" }),
    makeTx({ note: "", category_id: "eat", amount: 20, transaction_date: "2026-12-10" }),
  ];

  const metrics = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-16T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(metrics.recurringBills.length, 2);

  const netflix = metrics.recurringBills.find((b) => b.normalizedKey === "netflix.com");
  assert.ok(netflix);
  assert.equal(netflix.cadence, "monthly");
  assert.equal(netflix.nextExpectedDate, "2027-01-15");
  assert.equal(netflix.confidence, "high");
  assert.equal(netflix.reviewOnly, true);
  assert.equal(netflix.occurrenceCount, 3);

  const gym = metrics.recurringBills.find((b) => b.normalizedKey === "city gym");
  assert.ok(gym);
  assert.equal(gym.cadence, "weekly");
  assert.equal(gym.nextExpectedDate, "2026-12-08");
  assert.equal(gym.reviewOnly, true);
});

test("63: unusual transactions require sampleCount >= 3 and emit plain-language reason without fraud verdicts", () => {
  const transactions = [
    // Category "eat" has 4 samples — outlier should trigger
    makeTx({ id: "eat-1", category_id: "eat", amount: 12, note: "Lunch", transaction_date: "2026-11-10" }),
    makeTx({ id: "eat-2", category_id: "eat", amount: 14, note: "Lunch", transaction_date: "2026-11-20" }),
    makeTx({ id: "eat-3", category_id: "eat", amount: 15, note: "Dinner", transaction_date: "2026-12-02" }),
    makeTx({ id: "eat-outlier", category_id: "eat", amount: 180, note: "Group catering", transaction_date: "2026-12-06" }),
    // Category "health" has only 2 samples — MUST NOT trigger
    makeTx({ id: "hlth-1", category_id: "health", amount: 10, note: "Pharmacy", transaction_date: "2026-12-01" }),
    makeTx({ id: "hlth-2", category_id: "health", amount: 500, note: "Dental", transaction_date: "2026-12-05" }),
  ];

  const metrics = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(metrics.unusualTransactions.length, 1);
  const flagged = metrics.unusualTransactions[0];
  assert.equal(flagged.transactionId, "eat-outlier");
  assert.equal(flagged.sampleCount, 4);
  assert.ok(flagged.multiplier >= 10);
  assert.doesNotMatch(flagged.reason, /fraud|suspicious|scam/i);
  assert.match(flagged.reason, /baseline|usual/i);
});

test("64: daily average, projected month-end spend, and cash runway never fabricate balance from net movement", () => {
  const transactions = [
    makeTx({ type: "Revenue", amount: 5000, category_id: "salary", transaction_date: "2026-12-01" }),
    makeTx({ type: "Expenditure", amount: 600, category_id: "house", transaction_date: "2026-12-03" }),
    makeTx({ type: "Expenditure", amount: 400, category_id: "eat", transaction_date: "2026-12-08" }),
  ];

  // No opening balance -> runway MUST be unavailable despite +4000 monthly net movement!
  const noBalance = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    openingBalance: null,
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(noBalance.dailySpendAndRunway.dailyAverageSpend, 100);
  assert.equal(noBalance.dailySpendAndRunway.projectedMonthEndSpend, 3100);
  assert.equal(noBalance.dailySpendAndRunway.isProjected, true);
  assert.equal(noBalance.dailySpendAndRunway.cashRunway.status, "unavailable");
  assert.match(noBalance.dailySpendAndRunway.cashRunway.reason, /balance/i);

  // With openingBalance = 1000: usableBalance = 1000 + 5000 - 1000 = 5000 -> 50 days at 100/day
  const withBalance = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    openingBalance: 1000,
    periodMonth: 12,
    periodYear: 2026,
    transactions,
  });

  assert.equal(withBalance.dailySpendAndRunway.cashRunway.status, "available");
  assert.equal(withBalance.dailySpendAndRunway.cashRunway.usableBalance, 5000);
  assert.equal(withBalance.dailySpendAndRunway.cashRunway.days, 50);
});

test("65: income vs spending trend & savings rate handle zero/non-positive revenue without NaN", () => {
  const noIncome = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions: [
      makeTx({ type: "Expenditure", amount: 250, transaction_date: "2026-12-04" }),
    ],
  });

  assert.equal(noIncome.incomeVsSpendTrend.current.income, 0);
  assert.equal(noIncome.incomeVsSpendTrend.current.spend, 250);
  assert.equal(noIncome.incomeVsSpendTrend.current.net, -250);
  assert.equal(noIncome.incomeVsSpendTrend.current.savingsRate, null);
  assert.equal(noIncome.incomeVsSpendTrend.current.savingsRateStatus, "unavailable");

  const withIncome = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    transactions: [
      makeTx({ type: "Revenue", amount: 1000, category_id: "salary", transaction_date: "2026-12-01" }),
      makeTx({ type: "Expenditure", amount: 350, category_id: "eat", transaction_date: "2026-12-05" }),
    ],
  });

  assert.equal(withIncome.incomeVsSpendTrend.current.savingsRate, 65);
  assert.equal(withIncome.incomeVsSpendTrend.current.savingsRateStatus, "available");
  assert.ok(withIncome.incomeVsSpendTrend.series.length >= 4);
});

test("66: reconciliation health distinguishes missing statement coverage from 0% reconciled", () => {
  const transactions = [
    makeTx({ id: "tx-1", transaction_date: "2026-12-01" }),
    makeTx({ id: "tx-2", transaction_date: "2026-12-02" }),
    makeTx({ id: "tx-3", transaction_date: "2026-12-03" }),
    makeTx({ id: "tx-4", transaction_date: "2026-12-04" }),
  ];

  // Zero statements covering the period
  const noCoverage = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    reconciledIds: [],
    statementCoverageCount: 0,
    transactions,
  });

  assert.equal(noCoverage.reconciliationHealth.coverageKnown, false);
  assert.equal(noCoverage.reconciliationHealth.reconciledRate, null);
  assert.equal(noCoverage.reconciliationHealth.status, "no_statement_coverage");
  assert.match(noCoverage.reconciliationHealth.notice, /statement/i);

  // Known coverage with 3 of 4 reconciled
  const partialCoverage = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-12-10T12:00:00.000Z"),
    periodMonth: 12,
    periodYear: 2026,
    reconciledIds: new Set(["tx-1", "tx-2", "tx-3"]),
    statementCoverageCount: 1,
    transactions,
  });

  assert.equal(partialCoverage.reconciliationHealth.coverageKnown, true);
  assert.equal(partialCoverage.reconciliationHealth.reconciledCount, 3);
  assert.equal(partialCoverage.reconciliationHealth.eligibleCount, 4);
  assert.equal(partialCoverage.reconciliationHealth.reconciledRate, 75);
  assert.equal(partialCoverage.reconciliationHealth.status, "partial");
});

test("62 & 64 & 65 edge cases: biweekly cadence, Jan 31 -> Feb 28 clamping, year mode, and zero openingBalance", () => {
  const transactions = [
    makeTx({ note: "Biweekly Cleaner", category_id: "house", amount: 40, transaction_date: "2026-01-03" }),
    makeTx({ note: "Biweekly Cleaner", category_id: "house", amount: 40, transaction_date: "2026-01-17" }),
    makeTx({ note: "Biweekly Cleaner", category_id: "house", amount: 40, transaction_date: "2026-01-31" }),
    makeTx({ note: "Monthly Rent", category_id: "house", amount: 800, transaction_date: "2025-12-31" }),
    makeTx({ note: "Monthly Rent", category_id: "house", amount: 800, transaction_date: "2026-01-31" }),
  ];

  const jan = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-02-05T12:00:00.000Z"),
    openingBalance: 0,
    periodMonth: "2026-01",
    transactions,
  });

  assert.equal(jan.dailySpendAndRunway.cashRunway.status, "unavailable");

  const cleaner = jan.recurringBills.find((b) => b.normalizedKey === "biweekly cleaner");
  assert.ok(cleaner);
  assert.equal(cleaner.cadence, "biweekly");
  assert.equal(cleaner.nextExpectedDate, "2026-02-14");

  const rent = jan.recurringBills.find((b) => b.normalizedKey === "monthly rent");
  assert.ok(rent);
  assert.equal(rent.cadence, "monthly");
  assert.equal(rent.nextExpectedDate, "2026-02-28");

  const yearly = buildSmartDashboardMetrics({
    baseCurrencyCode: "USD",
    now: new Date("2026-02-05T12:00:00.000Z"),
    periodMode: "year",
    periodYear: 2026,
    transactions,
  });
  assert.equal(yearly.incomeVsSpendTrend.series.length, 12);
  assert.equal(yearly.incomeVsSpendTrend.series[0].spend, 920);
});
