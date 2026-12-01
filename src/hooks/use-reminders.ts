import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Linking } from "react-native";

import {
  DEFAULT_REMINDER_PREFERENCES,
  computeReminderSchedule,
  createNoopNotificationDriver,
  loadReminderPreferences,
  saveReminderPreferences,
  setGoalCadenceOverride,
  syncScheduledReminders,
  type GoalReminderCadence,
  type NotificationDriver,
  type NotificationPermissionState,
  type ReminderPreferences,
  type ReminderSchedulePlan,
  type ReminderStorageAdapter,
} from "@/features/reminders/reminder-scheduler";
import {
  calcTodaySummary,
  type TodaySummary,
} from "@/features/reminders/today-summary";
import { useAuth } from "@/hooks/use-auth";
import { useGoals } from "@/hooks/use-goals";
import { useTransactions } from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import { useAppStore } from "@/store/use-app-store";
import type { Goal } from "@/types/domain/goal";
import { toLocalDateString } from "@/utils/date";

const EMPTY_GOALS: Goal[] = [];
const EMPTY_SCHEDULE: ReminderSchedulePlan = {
  generatedAtIso: "",
  items: [],
  skippedReason: "disabled",
};

let activeNotificationDriver: NotificationDriver = createNoopNotificationDriver();

/**
 * Registers the runtime notification driver (e.g. an `expo-notifications`
 * adapter) across the app in a single call.
 */
export function setNotificationDriver(driver: NotificationDriver): void {
  activeNotificationDriver = driver;
}

export function getNotificationDriver(): NotificationDriver {
  return activeNotificationDriver;
}

const asyncReminderStorage: ReminderStorageAdapter = {
  getItem: (key) => AsyncStorage.getItem(key),
  removeItem: (key) => AsyncStorage.removeItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
};

export type UseRemindersOptions = {
  driver?: NotificationDriver;
};

export type ToggleRemindersResult = {
  ok: boolean;
  permissionStatus: NotificationPermissionState;
};

export type UseRemindersResult = {
  error: string | null;
  goals: Goal[];
  loading: boolean;
  openSystemSettings: () => Promise<void>;
  permissionDenied: boolean;
  permissionRevoked: boolean;
  permissionStatus: NotificationPermissionState;
  preferences: ReminderPreferences;
  refreshPermissions: () => Promise<NotificationPermissionState>;
  requestPermission: () => Promise<NotificationPermissionState>;
  saving: boolean;
  schedulePlan: ReminderSchedulePlan;
  setDailyEnabled: (enabled: boolean) => Promise<void>;
  setDailyTime: (time: string) => Promise<void>;
  setGoalCadence: (
    goalId: string,
    cadence: GoalReminderCadence,
  ) => Promise<void>;
  setGoalRemindersEnabled: (enabled: boolean) => Promise<ToggleRemindersResult>;
  setMasterEnabled: (enabled: boolean) => Promise<ToggleRemindersResult>;
  todaySummary: TodaySummary;
};

export function useReminders(
  options: UseRemindersOptions = {},
): UseRemindersResult {
  const driver = options.driver ?? activeNotificationDriver;
  const { user } = useAuth();
  const userId = user?.uid ?? "";
  const { workspace } = useWorkspace();
  const currency = useAppStore((state) => state.currency);
  const baseCurrencyCode = workspace?.default_currency ?? currency.code;

  const now = new Date();
  const localDateKey = toLocalDateString(now);
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const {
    data: transactions,
    isCacheComplete,
    isError: transactionsError,
  } = useTransactions(year, month);
  const { data: goals = EMPTY_GOALS } = useGoals();

  const [preferences, setPreferences] = useState<ReminderPreferences>(
    DEFAULT_REMINDER_PREFERENCES,
  );
  const [permissionStatus, setPermissionStatus] =
    useState<NotificationPermissionState>("undetermined");
  const [loadedTarget, setLoadedTarget] = useState<{
    driver: NotificationDriver;
    userId: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scheduledIdsRef = useRef<string[]>([]);
  const loaded =
    loadedTarget?.userId === userId && loadedTarget?.driver === driver;

  const refreshPermissions = useCallback(async () => {
    try {
      const status = await driver.getPermissionsAsync();
      setPermissionStatus(status);
      return status;
    } catch {
      return "undetermined" as const;
    }
  }, [driver]);

  const requestPermission = useCallback(async () => {
    try {
      const status = await driver.requestPermissionsAsync();
      setPermissionStatus(status);
      return status;
    } catch {
      setPermissionStatus("denied");
      return "denied" as const;
    }
  }, [driver]);

  useEffect(() => {
    let active = true;

    void Promise.all([
      loadReminderPreferences(asyncReminderStorage, userId),
      driver.getPermissionsAsync().catch(() => "undetermined" as const),
    ]).then(([storedPrefs, status]) => {
      if (!active) return;
      setPreferences(storedPrefs);
      setPermissionStatus(status);
      setError(null);
      setLoadedTarget({ driver, userId });
    });

    return () => {
      active = false;
    };
  }, [driver, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshPermissions();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [refreshPermissions]);

  const todaySummary = useMemo(
    () =>
      calcTodaySummary(transactions, baseCurrencyCode, localDateKey, {
        isCacheComplete,
        isError: transactionsError,
      }),
    [baseCurrencyCode, isCacheComplete, localDateKey, transactions, transactionsError],
  );

  const schedulePlan = useMemo(() => {
    if (!loaded) return EMPTY_SCHEDULE;
    return computeReminderSchedule({
      goals,
      permissionGranted: permissionStatus === "granted",
      preferences,
      todayConfirmedTxCount: todaySummary.confirmedCount,
    });
  }, [goals, loaded, permissionStatus, preferences, todaySummary.confirmedCount]);

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;

    void syncScheduledReminders(
      driver,
      schedulePlan,
      scheduledIdsRef.current,
    )
      .then((result) => {
        if (!cancelled) {
          scheduledIdsRef.current = result.scheduledIds;
        }
      })
      .catch((syncError) => {
        if (!cancelled) {
          setError(
            syncError instanceof Error
              ? syncError.message
              : "Could not update local reminder schedule.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [driver, loaded, schedulePlan]);

  const persistPreferences = useCallback(
    async (next: ReminderPreferences) => {
      setSaving(true);
      setError(null);
      try {
        const saved = await saveReminderPreferences(
          asyncReminderStorage,
          userId,
          next,
        );
        setPreferences(saved);
        return saved;
      } catch (saveError) {
        setError(
          saveError instanceof Error
            ? saveError.message
            : "Could not save reminder settings.",
        );
        return next;
      } finally {
        setSaving(false);
      }
    },
    [userId],
  );

  const setMasterEnabled = useCallback(
    async (enabled: boolean): Promise<ToggleRemindersResult> => {
      setError(null);
      if (!enabled) {
        await persistPreferences({ ...preferences, enabled: false });
        return { ok: true, permissionStatus };
      }

      // Permission is requested ONLY when the user explicitly opts in.
      const nextPermission = await requestPermission();
      if (nextPermission !== "granted") {
        await persistPreferences({ ...preferences, enabled: false });
        return { ok: false, permissionStatus: nextPermission };
      }

      await persistPreferences({ ...preferences, enabled: true });
      return { ok: true, permissionStatus: nextPermission };
    },
    [permissionStatus, persistPreferences, preferences, requestPermission],
  );

  const setDailyEnabled = useCallback(
    async (dailyEnabled: boolean) => {
      await persistPreferences({ ...preferences, dailyEnabled });
    },
    [persistPreferences, preferences],
  );

  const setDailyTime = useCallback(
    async (dailyTime: string) => {
      await persistPreferences({ ...preferences, dailyTime });
    },
    [persistPreferences, preferences],
  );

  const setGoalRemindersEnabled = useCallback(
    async (goalRemindersEnabled: boolean): Promise<ToggleRemindersResult> => {
      if (goalRemindersEnabled && !preferences.enabled) {
        const nextPermission = await requestPermission();
        if (nextPermission !== "granted") {
          await persistPreferences({
            ...preferences,
            enabled: false,
            goalRemindersEnabled: false,
          });
          return { ok: false, permissionStatus: nextPermission };
        }
        await persistPreferences({
          ...preferences,
          enabled: true,
          goalRemindersEnabled: true,
        });
        return { ok: true, permissionStatus: nextPermission };
      }

      await persistPreferences({ ...preferences, goalRemindersEnabled });
      return { ok: true, permissionStatus };
    },
    [permissionStatus, persistPreferences, preferences, requestPermission],
  );

  const setGoalCadence = useCallback(
    async (goalId: string, cadence: GoalReminderCadence) => {
      setSaving(true);
      setError(null);
      try {
        const updated = await setGoalCadenceOverride(
          asyncReminderStorage,
          userId,
          goalId,
          cadence,
        );
        setPreferences(updated);
      } catch (saveError) {
        setError(
          saveError instanceof Error
            ? saveError.message
            : "Could not save goal reminder cadence.",
        );
      } finally {
        setSaving(false);
      }
    },
    [userId],
  );

  const openSystemSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch {
      setError("Open your device Settings app and enable notifications for Finance Tracker.");
    }
  }, []);

  return {
    error,
    goals,
    loading: !loaded,
    openSystemSettings,
    permissionDenied: permissionStatus === "denied",
    permissionRevoked: preferences.enabled && permissionStatus === "denied",
    permissionStatus,
    preferences,
    refreshPermissions,
    requestPermission,
    saving,
    schedulePlan,
    setDailyEnabled,
    setDailyTime,
    setGoalCadence,
    setGoalRemindersEnabled,
    setMasterEnabled,
    todaySummary,
  };
}
