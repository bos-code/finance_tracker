import type { GoalStatus } from "@/contracts/backend";

export const REMINDER_ID_PREFIX = "ft-reminder:";
const PREFERENCES_STORAGE_PREFIX = "@finance-tracker/reminders/v1/prefs";
const MS_PER_DAY = 86_400_000;

export type GoalReminderCadence =
  | "auto"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "off";

export type ResolvedGoalCadence = Exclude<GoalReminderCadence, "auto">;

export const CADENCE_INTERVAL_DAYS: Record<
  Exclude<ResolvedGoalCadence, "off">,
  number
> = {
  weekly: 7,
  biweekly: 14,
  monthly: 30,
  quarterly: 90,
};

export type ReminderPreferences = {
  enabled: boolean;
  dailyEnabled: boolean;
  dailyTime: string;
  goalRemindersEnabled: boolean;
  goalOverrides: Record<string, GoalReminderCadence>;
};

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  enabled: false,
  dailyEnabled: true,
  dailyTime: "20:00",
  goalRemindersEnabled: false,
  goalOverrides: {},
};

export type NotificationPermissionState = "undetermined" | "granted" | "denied";

export type ScheduledNotificationRequest = {
  id: string;
  kind: "daily_checkin" | "goal_followup";
  goalId?: string;
  cadenceDays?: number;
  title: string;
  body: string;
  triggerAtIso: string;
  triggerTimestampMs: number;
};

/**
 * Typed adapter boundary so `expo-notifications` binds in a single line
 * without coupling core scheduling logic or tests to Expo native modules.
 */
export type NotificationDriver = {
  getPermissionsAsync: () => Promise<NotificationPermissionState>;
  requestPermissionsAsync: () => Promise<NotificationPermissionState>;
  scheduleNotificationAsync: (
    request: ScheduledNotificationRequest,
  ) => Promise<string>;
  cancelScheduledNotificationAsync: (identifier: string) => Promise<void>;
  getAllScheduledNotificationsAsync?: () => Promise<
    readonly { identifier: string }[]
  >;
  cancelAllScheduledNotificationsAsync?: () => Promise<void>;
};

export type ReminderStorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  removeItem: (key: string) => Promise<void>;
  setItem: (key: string, value: string) => Promise<void>;
};

export type GoalReminderCandidate = {
  id: string;
  title?: string | null;
  status: GoalStatus | "paused" | "deleted" | string;
  target_date: string | null;
  completed_at?: string | null;
  deleted_at?: string | null;
};

export type ReminderSchedulePlan = {
  generatedAtIso: string;
  items: ScheduledNotificationRequest[];
  skippedReason: "disabled" | "permission_denied" | null;
};

export type SyncScheduledRemindersResult = {
  cancelledIds: string[];
  scheduledIds: string[];
};

const VALID_CADENCES = new Set<GoalReminderCadence>([
  "auto",
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "off",
]);

export function createNoopNotificationDriver(): NotificationDriver {
  return {
    async getPermissionsAsync() {
      return "undetermined";
    },
    async requestPermissionsAsync() {
      return "denied";
    },
    async scheduleNotificationAsync(request) {
      return request.id;
    },
    async cancelScheduledNotificationAsync() {},
    async getAllScheduledNotificationsAsync() {
      return [];
    },
    async cancelAllScheduledNotificationsAsync() {},
  };
}

export function parseDailyTime(value: string | null | undefined): {
  hour: number;
  minute: number;
} {
  if (typeof value !== "string") return { hour: 20, minute: 0 };
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return { hour: 20, minute: 0 };
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return { hour: 20, minute: 0 };
  }
  return { hour, minute };
}

export function formatDailyTime(hour: number, minute: number): string {
  const safeHour = ((Math.trunc(hour) % 24) + 24) % 24;
  const safeMinute = ((Math.trunc(minute) % 60) + 60) % 60;
  return `${String(safeHour).padStart(2, "0")}:${String(safeMinute).padStart(2, "0")}`;
}

export function shiftDailyTime(time: string, deltaMinutes: number): string {
  const { hour, minute } = parseDailyTime(time);
  const totalMinutes = (hour * 60 + minute + deltaMinutes + 1440) % 1440;
  return formatDailyTime(Math.floor(totalMinutes / 60), totalMinutes % 60);
}

function parseLocalDateMidnight(dateStr: string | null | undefined): Date | null {
  if (typeof dateStr !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

export function goalCadenceForHorizon({
  allowMissingTargetDateMonthlyFallback = false,
  now = new Date(),
  override,
  targetDate,
}: {
  allowMissingTargetDateMonthlyFallback?: boolean;
  now?: Date;
  override?: GoalReminderCadence;
  targetDate: string | null | undefined;
}): {
  cadence: ResolvedGoalCadence;
  intervalDays: number | null;
} {
  if (override === "off") {
    return { cadence: "off", intervalDays: null };
  }
  if (override && override !== "auto" && VALID_CADENCES.has(override)) {
    return {
      cadence: override,
      intervalDays: CADENCE_INTERVAL_DAYS[override],
    };
  }

  const targetMidnight = parseLocalDateMidnight(targetDate);
  if (!targetMidnight) {
    if (allowMissingTargetDateMonthlyFallback) {
      return { cadence: "monthly", intervalDays: CADENCE_INTERVAL_DAYS.monthly };
    }
    return { cadence: "off", intervalDays: null };
  }

  const todayMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const horizonDays = Math.round(
    (targetMidnight.getTime() - todayMidnight.getTime()) / MS_PER_DAY,
  );

  if (horizonDays <= 31) {
    return { cadence: "weekly", intervalDays: CADENCE_INTERVAL_DAYS.weekly };
  }
  if (horizonDays <= 92) {
    return { cadence: "biweekly", intervalDays: CADENCE_INTERVAL_DAYS.biweekly };
  }
  if (horizonDays <= 365) {
    return { cadence: "monthly", intervalDays: CADENCE_INTERVAL_DAYS.monthly };
  }
  return { cadence: "quarterly", intervalDays: CADENCE_INTERVAL_DAYS.quarterly };
}

function isGoalEligibleForReminders(goal: GoalReminderCandidate): boolean {
  if (goal.status !== "active") return false;
  if ((goal.completed_at ?? null) !== null) return false;
  if ((goal.deleted_at ?? null) !== null) return false;
  return true;
}

/**
 * Computes the deterministic local notification schedule from user preferences,
 * permission status, confirmed activity today, and active goals.
 *
 * Notification titles and bodies are intentionally generic and never include
 * monetary amounts, currencies, account names, or user-entered strings.
 */
export function computeReminderSchedule({
  allowMissingTargetDateMonthlyFallback = false,
  goals,
  now = new Date(),
  permissionGranted,
  preferences,
  todayConfirmedTxCount,
}: {
  allowMissingTargetDateMonthlyFallback?: boolean;
  goals: readonly GoalReminderCandidate[];
  now?: Date;
  permissionGranted: boolean;
  preferences: ReminderPreferences;
  todayConfirmedTxCount: number;
}): ReminderSchedulePlan {
  const generatedAtIso = now.toISOString();

  if (!preferences.enabled) {
    return { generatedAtIso, items: [], skippedReason: "disabled" };
  }
  if (!permissionGranted) {
    return { generatedAtIso, items: [], skippedReason: "permission_denied" };
  }

  const { hour, minute } = parseDailyTime(preferences.dailyTime);
  const items: ScheduledNotificationRequest[] = [];

  if (preferences.dailyEnabled) {
    const todayTrigger = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      hour,
      minute,
      0,
      0,
    );
    const shouldSkipToday =
      todayConfirmedTxCount > 0 || todayTrigger.getTime() <= now.getTime();
    const triggerDate = shouldSkipToday
      ? new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + 1,
          hour,
          minute,
          0,
          0,
        )
      : todayTrigger;

    items.push({
      id: `${REMINDER_ID_PREFIX}daily`,
      kind: "daily_checkin",
      title: "Daily check-in",
      body: "Remember to log today's spending.",
      triggerAtIso: triggerDate.toISOString(),
      triggerTimestampMs: triggerDate.getTime(),
    });
  }

  if (preferences.goalRemindersEnabled) {
    for (const goal of goals) {
      if (!isGoalEligibleForReminders(goal)) continue;

      const resolved = goalCadenceForHorizon({
        allowMissingTargetDateMonthlyFallback,
        now,
        override: preferences.goalOverrides[goal.id],
        targetDate: goal.target_date,
      });
      if (resolved.cadence === "off" || resolved.intervalDays == null) continue;

      const triggerDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + resolved.intervalDays,
        hour,
        minute,
        0,
        0,
      );

      items.push({
        id: `${REMINDER_ID_PREFIX}goal:${goal.id}`,
        kind: "goal_followup",
        goalId: goal.id,
        cadenceDays: resolved.intervalDays,
        title: "Goal check-in",
        body: "Take a moment to review your active saving goal.",
        triggerAtIso: triggerDate.toISOString(),
        triggerTimestampMs: triggerDate.getTime(),
      });
    }
  }

  return {
    generatedAtIso,
    items,
    skippedReason: null,
  };
}

/**
 * Cancels previously scheduled reminder notifications and schedules the current plan.
 */
export async function syncScheduledReminders(
  driver: NotificationDriver,
  plan: ReminderSchedulePlan,
  trackedIdentifiers: readonly string[] = [],
): Promise<SyncScheduledRemindersResult> {
  const existingIds = new Set<string>(
    trackedIdentifiers.filter((id) => id.startsWith(REMINDER_ID_PREFIX)),
  );

  if (driver.getAllScheduledNotificationsAsync) {
    const scheduled = await driver.getAllScheduledNotificationsAsync();
    for (const entry of scheduled) {
      if (entry.identifier.startsWith(REMINDER_ID_PREFIX)) {
        existingIds.add(entry.identifier);
      }
    }
  }

  const cancelledIds: string[] = [];
  if (existingIds.size > 0) {
    for (const identifier of existingIds) {
      await driver.cancelScheduledNotificationAsync(identifier);
      cancelledIds.push(identifier);
    }
  } else if (
    plan.items.length === 0 &&
    !driver.getAllScheduledNotificationsAsync &&
    driver.cancelAllScheduledNotificationsAsync
  ) {
    await driver.cancelAllScheduledNotificationsAsync();
  }

  const scheduledIds: string[] = [];
  for (const item of plan.items) {
    const scheduledId = await driver.scheduleNotificationAsync(item);
    scheduledIds.push(scheduledId);
  }

  return { cancelledIds, scheduledIds };
}

export function reminderPreferencesStorageKey(userId: string): string {
  return `${PREFERENCES_STORAGE_PREFIX}/${userId}`;
}

function cloneDefaultPreferences(): ReminderPreferences {
  return {
    ...DEFAULT_REMINDER_PREFERENCES,
    goalOverrides: {},
  };
}

export function normalizeReminderPreferences(
  value: unknown,
): ReminderPreferences {
  if (!value || typeof value !== "object") {
    return cloneDefaultPreferences();
  }
  const record = value as Record<string, unknown>;
  const { hour, minute } = parseDailyTime(
    typeof record.dailyTime === "string" ? record.dailyTime : undefined,
  );

  const rawOverrides =
    record.goalOverrides && typeof record.goalOverrides === "object"
      ? (record.goalOverrides as Record<string, unknown>)
      : {};
  const goalOverrides: Record<string, GoalReminderCadence> = {};

  for (const [goalId, rawCadence] of Object.entries(rawOverrides)) {
    if (
      typeof goalId === "string" &&
      goalId.length > 0 &&
      typeof rawCadence === "string" &&
      VALID_CADENCES.has(rawCadence as GoalReminderCadence) &&
      rawCadence !== "auto"
    ) {
      goalOverrides[goalId] = rawCadence as GoalReminderCadence;
    }
  }

  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : false,
    dailyEnabled:
      typeof record.dailyEnabled === "boolean" ? record.dailyEnabled : true,
    dailyTime: formatDailyTime(hour, minute),
    goalRemindersEnabled:
      typeof record.goalRemindersEnabled === "boolean"
        ? record.goalRemindersEnabled
        : false,
    goalOverrides,
  };
}

export async function loadReminderPreferences(
  storage: Pick<ReminderStorageAdapter, "getItem">,
  userId: string,
): Promise<ReminderPreferences> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) return cloneDefaultPreferences();

  try {
    const raw = await storage.getItem(reminderPreferencesStorageKey(cleanUserId));
    if (!raw) return cloneDefaultPreferences();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return cloneDefaultPreferences();
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.ownerUserId === "string" &&
      record.ownerUserId !== cleanUserId
    ) {
      return cloneDefaultPreferences();
    }
    return normalizeReminderPreferences(record);
  } catch {
    return cloneDefaultPreferences();
  }
}

export async function saveReminderPreferences(
  storage: Pick<ReminderStorageAdapter, "setItem">,
  userId: string,
  preferences: ReminderPreferences,
): Promise<ReminderPreferences> {
  const cleanUserId = userId.trim();
  const normalized = normalizeReminderPreferences(preferences);
  if (!cleanUserId) return normalized;

  await storage.setItem(
    reminderPreferencesStorageKey(cleanUserId),
    JSON.stringify({
      ownerUserId: cleanUserId,
      ...normalized,
    }),
  );
  return normalized;
}

export async function setGoalCadenceOverride(
  storage: Pick<ReminderStorageAdapter, "getItem" | "setItem">,
  userId: string,
  goalId: string,
  cadence: GoalReminderCadence,
): Promise<ReminderPreferences> {
  const current = await loadReminderPreferences(storage, userId);
  const nextOverrides = { ...current.goalOverrides };
  if (cadence === "auto") {
    delete nextOverrides[goalId];
  } else {
    nextOverrides[goalId] = cadence;
  }
  return saveReminderPreferences(storage, userId, {
    ...current,
    goalOverrides: nextOverrides,
  });
}

export async function clearReminderPreferences(
  storage: Pick<ReminderStorageAdapter, "removeItem">,
  userId: string,
): Promise<void> {
  const cleanUserId = userId.trim();
  if (!cleanUserId) return;
  await storage.removeItem(reminderPreferencesStorageKey(cleanUserId));
}
