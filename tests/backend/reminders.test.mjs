import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { calcTodaySummary } from "../../src/features/reminders/today-summary.ts";
import {
  DEFAULT_REMINDER_PREFERENCES,
  computeReminderSchedule,
  goalCadenceForHorizon,
  loadReminderPreferences,
  saveReminderPreferences,
  setGoalCadenceOverride,
  syncScheduledReminders,
} from "../../src/features/reminders/reminder-scheduler.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function makeTx(overrides = {}) {
  return {
    account_id: "acc-1",
    amount: 25,
    base_amount: 25,
    base_currency_code: "USD",
    category_id: "food",
    created_at: "2026-08-03T09:00:00.000Z",
    currency_code: "USD",
    deleted_at: null,
    exchange_rate: 1,
    id: crypto.randomUUID(),
    lifecycle: "confirmed",
    note: "Lunch",
    sync_state: "synced",
    transaction_date: "2026-08-03",
    type: "Expenditure",
    user_id: "user-1",
    workspace_id: "ws-1",
    ...overrides,
  };
}

function makeGoal(overrides = {}) {
  return {
    color: "#2FD3A0",
    completed_at: null,
    created_at: "2026-08-01T00:00:00.000Z",
    currency_code: "USD",
    deleted_at: null,
    goal_type: "saving",
    icon_name: "target",
    id: crypto.randomUUID(),
    notes: null,
    saved_amount: 400,
    status: "active",
    target_amount: 2500,
    target_date: "2026-08-20",
    title: "Emergency Vault",
    updated_at: "2026-08-01T00:00:00.000Z",
    user_id: "user-1",
    workspace_id: "ws-1",
    ...overrides,
  };
}

function createMemoryStorage() {
  const store = new Map();
  return {
    store,
    async getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async removeItem(key) {
      store.delete(key);
    },
    async setItem(key, value) {
      store.set(key, value);
    },
  };
}

function createMockDriver(initialPermission = "granted") {
  let permission = initialPermission;
  const scheduled = new Map();
  const cancelledIds = [];

  return {
    cancelledIds,
    scheduled,
    setPermission(next) {
      permission = next;
    },
    async getPermissionsAsync() {
      return permission;
    },
    async requestPermissionsAsync() {
      return permission;
    },
    async scheduleNotificationAsync(request) {
      scheduled.set(request.id, request);
      return request.id;
    },
    async cancelScheduledNotificationAsync(identifier) {
      cancelledIds.push(identifier);
      scheduled.delete(identifier);
    },
    async getAllScheduledNotificationsAsync() {
      return [...scheduled.keys()].map((identifier) => ({ identifier }));
    },
  };
}

test("calcTodaySummary sums only confirmed, non-deleted, matching-base-currency transactions for localDateKey", () => {
  const summary = calcTodaySummary(
    [
      makeTx({ amount: 120.5, base_amount: 120.5, type: "Revenue" }),
      makeTx({ amount: 19.25, base_amount: 19.25, type: "Expenditure" }),
      makeTx({
        amount: 1000,
        base_amount: 10.75,
        currency_code: "EUR",
        base_currency_code: "USD",
        type: "Expenditure",
      }),
      // Different local date -> ignored completely
      makeTx({
        amount: 999,
        base_amount: 999,
        transaction_date: "2026-08-02",
        type: "Expenditure",
      }),
      // Soft deleted -> ignored
      makeTx({
        amount: 50,
        base_amount: 50,
        deleted_at: "2026-08-03T10:00:00.000Z",
      }),
      makeTx({
        amount: 60,
        base_amount: 60,
        lifecycle: "deleted",
      }),
      // Unconfirmed lifecycle -> ignored
      makeTx({
        amount: 45,
        base_amount: 45,
        lifecycle: "draft",
      }),
      makeTx({
        amount: 35,
        base_amount: 35,
        lifecycle: "pending_confirmation",
      }),
      makeTx({
        amount: 15,
        base_amount: 15,
        lifecycle: "needs_review",
      }),
      // Mismatched base currency -> tracked as excluded
      makeTx({
        amount: 5000,
        base_amount: 5000,
        base_currency_code: "NGN",
        currency_code: "NGN",
      }),
      // Unsynced local -> tracked as unsyncedLocalCount
      makeTx({
        amount: 12,
        base_amount: 12,
        sync_state: "queued",
      }),
    ],
    "USD",
    "2026-08-03",
  );

  assert.equal(summary.localDateKey, "2026-08-03");
  assert.equal(summary.baseCurrencyCode, "USD");
  assert.equal(summary.moneyIn, 120.5);
  assert.equal(summary.moneyOut, 30);
  assert.equal(summary.net, 90.5);
  assert.equal(summary.confirmedCount, 3);
  assert.equal(summary.excludedCurrencyCount, 1);
  assert.deepEqual(summary.excludedCurrencies, ["NGN"]);
  assert.equal(summary.unsyncedLocalCount, 1);
  assert.equal(summary.hasIncompleteData, true);
  assert.equal(summary.isCacheComplete, true);
});

test("calcTodaySummary distinguishes incomplete/uncached data from genuine zero", () => {
  const uncached = calcTodaySummary(null, "USD", "2026-08-03", {
    isCacheComplete: false,
  });
  assert.equal(uncached.moneyIn, 0);
  assert.equal(uncached.moneyOut, 0);
  assert.equal(uncached.hasIncompleteData, true);
  assert.equal(uncached.isCacheComplete, false);

  const partial = calcTodaySummary([], "USD", "2026-08-03", {
    isCacheComplete: false,
  });
  assert.equal(partial.hasIncompleteData, true);
  assert.equal(partial.isCacheComplete, false);

  const knownZero = calcTodaySummary([], "USD", "2026-08-03", {
    isCacheComplete: true,
  });
  assert.equal(knownZero.moneyIn, 0);
  assert.equal(knownZero.moneyOut, 0);
  assert.equal(knownZero.confirmedCount, 0);
  assert.equal(knownZero.hasIncompleteData, false);
  assert.equal(knownZero.isCacheComplete, true);
});

test("DEFAULT_REMINDER_PREFERENCES disables master and goal reminders by default with 20:00 daily time", () => {
  assert.equal(DEFAULT_REMINDER_PREFERENCES.enabled, false);
  assert.equal(DEFAULT_REMINDER_PREFERENCES.goalRemindersEnabled, false);
  assert.equal(DEFAULT_REMINDER_PREFERENCES.dailyTime, "20:00");
});

test("computeReminderSchedule returns empty plan when master switch is off or permission is denied", () => {
  const now = new Date(2026, 7, 3, 14, 0, 0);
  const goals = [makeGoal({ target_date: "2026-08-20" })];

  const defaultOff = computeReminderSchedule({
    goals,
    now,
    permissionGranted: true,
    preferences: DEFAULT_REMINDER_PREFERENCES,
    todayConfirmedTxCount: 0,
  });
  assert.equal(defaultOff.items.length, 0);

  const permissionDenied = computeReminderSchedule({
    goals,
    now,
    permissionGranted: false,
    preferences: {
      ...DEFAULT_REMINDER_PREFERENCES,
      enabled: true,
      goalRemindersEnabled: true,
    },
    todayConfirmedTxCount: 0,
  });
  assert.equal(permissionDenied.items.length, 0);
});

test("computeReminderSchedule schedules daily check-in today before 20:00 and skips today when confirmed tx exists", () => {
  const nowBefore = new Date(2026, 7, 3, 14, 30, 0);

  const withNoTx = computeReminderSchedule({
    goals: [],
    now: nowBefore,
    permissionGranted: true,
    preferences: {
      ...DEFAULT_REMINDER_PREFERENCES,
      dailyEnabled: true,
      dailyTime: "20:00",
      enabled: true,
    },
    todayConfirmedTxCount: 0,
  });
  assert.equal(withNoTx.items.length, 1);
  assert.equal(withNoTx.items[0].kind, "daily_checkin");
  assert.equal(withNoTx.items[0].title, "Daily check-in");
  assert.equal(withNoTx.items[0].body, "Remember to log today's spending.");
  const scheduledToday = new Date(withNoTx.items[0].triggerTimestampMs);
  assert.equal(scheduledToday.getFullYear(), 2026);
  assert.equal(scheduledToday.getMonth(), 7);
  assert.equal(scheduledToday.getDate(), 3);
  assert.equal(scheduledToday.getHours(), 20);
  assert.equal(scheduledToday.getMinutes(), 0);

  const withConfirmedTx = computeReminderSchedule({
    goals: [],
    now: nowBefore,
    permissionGranted: true,
    preferences: {
      ...DEFAULT_REMINDER_PREFERENCES,
      dailyEnabled: true,
      dailyTime: "20:00",
      enabled: true,
    },
    todayConfirmedTxCount: 2,
  });
  assert.equal(withConfirmedTx.items.length, 1);
  const scheduledNextDay = new Date(withConfirmedTx.items[0].triggerTimestampMs);
  assert.equal(scheduledNextDay.getFullYear(), 2026);
  assert.equal(scheduledNextDay.getMonth(), 7);
  assert.equal(scheduledNextDay.getDate(), 4);
  assert.equal(scheduledNextDay.getHours(), 20);
  assert.equal(scheduledNextDay.getMinutes(), 0);
});

test("goalCadenceForHorizon maps horizon boundaries accurately and handles overrides/missing dates", () => {
  const now = new Date(2026, 7, 3, 10, 0, 0); // 2026-08-03

  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2026-08-10", now }), {
    cadence: "weekly",
    intervalDays: 7,
  });
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2026-09-03", now }), {
    cadence: "weekly",
    intervalDays: 7,
  }); // exactly 31 days
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2026-09-04", now }), {
    cadence: "biweekly",
    intervalDays: 14,
  }); // 32 days
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2026-11-03", now }), {
    cadence: "biweekly",
    intervalDays: 14,
  }); // exactly 92 days
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2026-11-04", now }), {
    cadence: "monthly",
    intervalDays: 30,
  }); // 93 days
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2027-08-03", now }), {
    cadence: "monthly",
    intervalDays: 30,
  }); // exactly 365 days
  assert.deepEqual(goalCadenceForHorizon({ targetDate: "2027-08-04", now }), {
    cadence: "quarterly",
    intervalDays: 90,
  }); // 366 days

  // Missing target_date defaults safely to off
  assert.deepEqual(goalCadenceForHorizon({ targetDate: null, now }), {
    cadence: "off",
    intervalDays: null,
  });

  // Missing target_date uses monthly fallback only when explicitly enabled
  assert.deepEqual(
    goalCadenceForHorizon({
      allowMissingTargetDateMonthlyFallback: true,
      targetDate: null,
      now,
    }),
    {
      cadence: "monthly",
      intervalDays: 30,
    },
  );

  // Explicit override wins over auto horizon and missing target_date
  assert.deepEqual(
    goalCadenceForHorizon({
      override: "off",
      targetDate: "2026-08-10",
      now,
    }),
    {
      cadence: "off",
      intervalDays: null,
    },
  );
  assert.deepEqual(
    goalCadenceForHorizon({
      override: "monthly",
      targetDate: null,
      now,
    }),
    {
      cadence: "monthly",
      intervalDays: 30,
    },
  );
});

test("computeReminderSchedule respects goal overrides, skips completed/paused/deleted goals, and omits sensitive data", () => {
  const now = new Date(2026, 7, 3, 12, 0, 0);
  const activeGoal = makeGoal({
    id: "goal-active-1",
    saved_amount: 1250,
    target_amount: 5000,
    target_date: "2026-08-24", // 21 days -> weekly (7d)
    title: "Chase Checking Reserve",
  });
  const overriddenOffGoal = makeGoal({
    id: "goal-off-1",
    target_date: "2026-08-15",
  });
  const missingDateExplicitGoal = makeGoal({
    id: "goal-nodate-enabled",
    target_date: null,
  });
  const missingDateAutoGoal = makeGoal({
    id: "goal-nodate-auto",
    target_date: null,
  });
  const completedGoal = makeGoal({
    completed_at: "2026-08-01T00:00:00.000Z",
    id: "goal-completed",
    status: "completed",
    target_date: "2026-08-20",
  });
  const pausedGoal = makeGoal({
    id: "goal-paused",
    status: "paused",
    target_date: "2026-08-20",
  });
  const deletedGoal = makeGoal({
    deleted_at: "2026-08-02T00:00:00.000Z",
    id: "goal-deleted",
    status: "active",
    target_date: "2026-08-20",
  });

  const plan = computeReminderSchedule({
    goals: [
      activeGoal,
      overriddenOffGoal,
      missingDateExplicitGoal,
      missingDateAutoGoal,
      completedGoal,
      pausedGoal,
      deletedGoal,
    ],
    now,
    permissionGranted: true,
    preferences: {
      dailyEnabled: false,
      dailyTime: "20:00",
      enabled: true,
      goalOverrides: {
        "goal-nodate-enabled": "monthly",
        "goal-off-1": "off",
      },
      goalRemindersEnabled: true,
    },
    todayConfirmedTxCount: 0,
  });

  assert.equal(plan.items.length, 2);
  const byGoalId = new Map(plan.items.map((item) => [item.goalId, item]));
  assert.equal(byGoalId.get("goal-active-1")?.cadenceDays, 7);
  assert.equal(byGoalId.get("goal-nodate-enabled")?.cadenceDays, 30);
  assert.equal(byGoalId.has("goal-off-1"), false);
  assert.equal(byGoalId.has("goal-nodate-auto"), false);
  assert.equal(byGoalId.has("goal-completed"), false);
  assert.equal(byGoalId.has("goal-paused"), false);
  assert.equal(byGoalId.has("goal-deleted"), false);

  for (const item of plan.items) {
    assert.doesNotMatch(item.title, /\d|USD|NGN|EUR|Chase/i);
    assert.doesNotMatch(item.body, /\d|USD|NGN|EUR|Chase/i);
  }
});

test("persisted preferences & overrides are strictly scoped per userId and syncScheduledReminders reconciles driver", async () => {
  const storage = createMemoryStorage();

  await saveReminderPreferences(storage, "user-a", {
    ...DEFAULT_REMINDER_PREFERENCES,
    dailyTime: "19:30",
    enabled: true,
    goalRemindersEnabled: true,
  });
  await setGoalCadenceOverride(storage, "user-a", "goal-1", "biweekly");

  const loadedA = await loadReminderPreferences(storage, "user-a");
  const loadedB = await loadReminderPreferences(storage, "user-b");

  assert.equal(loadedA.enabled, true);
  assert.equal(loadedA.dailyTime, "19:30");
  assert.equal(loadedA.goalOverrides["goal-1"], "biweekly");
  assert.deepEqual(loadedB, DEFAULT_REMINDER_PREFERENCES);

  const driver = createMockDriver("granted");
  const plan = computeReminderSchedule({
    goals: [makeGoal({ id: "goal-1", target_date: "2026-08-20" })],
    now: new Date(2026, 7, 3, 12, 0, 0),
    permissionGranted: true,
    preferences: loadedA,
    todayConfirmedTxCount: 0,
  });

  const firstSync = await syncScheduledReminders(driver, plan);
  assert.equal(firstSync.scheduledIds.length, 2);
  assert.equal(driver.scheduled.size, 2);

  // Disabling master switch clears previously scheduled reminders
  const emptyPlan = computeReminderSchedule({
    goals: [makeGoal({ id: "goal-1", target_date: "2026-08-20" })],
    now: new Date(2026, 7, 3, 12, 0, 0),
    permissionGranted: true,
    preferences: { ...loadedA, enabled: false },
    todayConfirmedTxCount: 0,
  });

  const secondSync = await syncScheduledReminders(driver, emptyPlan);
  assert.equal(secondSync.scheduledIds.length, 0);
  assert.equal(secondSync.cancelledIds.length, 2);
  assert.equal(driver.scheduled.size, 0);
});

test("source tree contains zero SMS or NotificationListener identifiers", () => {
  const banned = [
    ["Notification", "Listener"].join(""),
    ["READ", "_SMS"].join(""),
    ["RECEIVE", "_SMS"].join(""),
    ["Sms", "Retriever"].join(""),
    ["Sms", "Receiver"].join(""),
  ];
  const srcRoot = join(ROOT, "src");
  const stack = [srcRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        stack.push(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
        const text = readFileSync(full, "utf8");
        for (const token of banned) {
          assert.equal(
            text.includes(token),
            false,
            `${relative(ROOT, full)} must not contain ${token}`,
          );
        }
      }
    }
  }
});
