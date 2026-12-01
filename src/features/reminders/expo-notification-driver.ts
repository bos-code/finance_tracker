import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import {
  createNoopNotificationDriver,
  type NotificationDriver,
  type NotificationPermissionState,
  type ScheduledNotificationRequest,
} from "@/features/reminders/reminder-scheduler";

function mapPermissionStatus(
  status: Notifications.PermissionStatus,
): NotificationPermissionState {
  if (status === Notifications.PermissionStatus.GRANTED) return "granted";
  if (status === Notifications.PermissionStatus.DENIED) return "denied";
  return "undetermined";
}

/**
 * Runtime `NotificationDriver` backed by `expo-notifications` on native builds
 * and a safe no-op adapter on web SSR/browser targets.
 */
export function createExpoNotificationDriver(): NotificationDriver {
  if (Platform.OS === "web") {
    return createNoopNotificationDriver();
  }

  return {
    cancelAllScheduledNotificationsAsync: () =>
      Notifications.cancelAllScheduledNotificationsAsync(),
    cancelScheduledNotificationAsync: (identifier) =>
      Notifications.cancelScheduledNotificationAsync(identifier),
    getAllScheduledNotificationsAsync: async () => {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      return scheduled.map((item) => ({ identifier: item.identifier }));
    },
    getPermissionsAsync: async () => {
      const response = await Notifications.getPermissionsAsync();
      return mapPermissionStatus(response.status);
    },
    requestPermissionsAsync: async () => {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("reminders", {
          // AndroidImportance.DEFAULT === 5
          importance: 5 as Notifications.AndroidImportance,
          name: "Daily check-in & goal reminders",
        }).catch(() => undefined);
      }
      const response = await Notifications.requestPermissionsAsync();
      return mapPermissionStatus(response.status);
    },
    scheduleNotificationAsync: (request: ScheduledNotificationRequest) =>
      Notifications.scheduleNotificationAsync({
        content: {
          body: request.body,
          data: { kind: request.kind },
          title: request.title,
        },
        identifier: request.id,
        trigger: {
          date: new Date(request.triggerTimestampMs),
          type: Notifications.SchedulableTriggerInputTypes.DATE,
        },
      }),
  };
}
