import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOffline } from "@/context/offline-context";
import { formatLastSyncedAt } from "@/features/transactions/offline-queue";

type BannerState = {
  accessibilityLabel?: string;
  action?: () => unknown;
  actionLabel?: string;
  icon: string;
  message: string;
  signal: string;
};

export function OfflineBanner() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const {
    conflictCount,
    failedCount,
    isOnline,
    isSyncing,
    justSynced,
    lastSyncedAt,
    openConflictResolver,
    pendingCount,
    retryFailed,
    syncNow,
  } = useOffline();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const visible =
    !isOnline ||
    isSyncing ||
    justSynced ||
    pendingCount > 0 ||
    failedCount > 0 ||
    conflictCount > 0;
  const [rendered, setRendered] = useState(visible);
  const progress = useSharedValue(visible ? 1 : 0);

  if (visible && !rendered) {
    setRendered(true);
  }

  useEffect(() => {
    if (visible) {
      if (reduceMotion) {
        cancelAnimation(progress);
        progress.set(1);
        return;
      }
      progress.set(withTiming(1, { duration: 180 }));
      return;
    }

    if (reduceMotion) {
      cancelAnimation(progress);
      progress.set(0);
      const timer = setTimeout(() => setRendered(false), 0);
      return () => clearTimeout(timer);
    }

    progress.set(withTiming(0, { duration: 200 }));
    const timer = setTimeout(() => setRendered(false), 210);
    return () => clearTimeout(timer);
  }, [progress, reduceMotion, visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      {
        translateY: reduceMotion
          ? 0
          : interpolate(progress.value, [0, 1], [-16, 0]),
      },
    ],
  }));

  if (!rendered) return null;

  const state: BannerState = (() => {
    if (conflictCount > 0) {
      return {
        accessibilityLabel:
          conflictCount === 1 ? "Review conflict" : "Resolve conflicts",
        action: openConflictResolver,
        actionLabel:
          conflictCount === 1 ? "Review conflict" : "Resolve conflicts",
        icon: "alert-octagon-outline",
        message: `${conflictCount} ${conflictCount === 1 ? "sync conflict" : "sync conflicts"}`,
        signal: palette.expense,
      };
    }
    if (failedCount > 0) {
      return {
        accessibilityLabel: "Retry synchronization",
        action: isOnline ? retryFailed : undefined,
        actionLabel: isOnline ? "Retry" : undefined,
        icon: "cloud-alert-outline",
        message: `Sync failed · ${failedCount} ${failedCount === 1 ? "change" : "changes"}`,
        signal: palette.warning,
      };
    }
    if (justSynced) {
      return {
        accessibilityLabel: undefined,
        action: undefined,
        actionLabel: undefined,
        icon: "check-circle-outline",
        message: "Ledger synchronized",
        signal: palette.income,
      };
    }
    if (isSyncing) {
      return {
        accessibilityLabel: undefined,
        action: undefined,
        actionLabel: undefined,
        icon: "sync",
        message: `Synchronizing ${pendingCount} ${pendingCount === 1 ? "queued change" : "queued changes"}`,
        signal: palette.signalCyan,
      };
    }
    if (isOnline && pendingCount > 0) {
      return {
        accessibilityLabel: "Sync pending changes",
        action: syncNow,
        actionLabel: "Sync",
        icon: "cloud-clock-outline",
        message: `Needs sync · ${pendingCount} ${pendingCount === 1 ? "queued change" : "queued changes"}`,
        signal: palette.warning,
      };
    }
    return {
      accessibilityLabel: undefined,
      action: undefined,
      actionLabel: undefined,
      icon: "wifi-off",
      message:
        pendingCount > 0
          ? `Offline · ${pendingCount} ${pendingCount === 1 ? "queued change" : "queued changes"}`
          : "Offline · new entries save on this device",
      signal: palette.warning,
    };
  })();

  const lastSyncedLabel =
    lastSyncedAt != null
      ? `Last synced ${formatLastSyncedAt(lastSyncedAt)}`
      : null;

  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      pointerEvents={visible ? "auto" : "none"}
      style={[styles.outer, animatedStyle]}>
      <View
        style={[
          styles.banner,
          { paddingTop: Math.max(insets.top, 8) },
        ]}>
        <View style={[styles.signalBar, { backgroundColor: state.signal }]} />
        <MaterialCommunityIcons
          color={state.signal}
          name={state.icon as never}
          size={18}
        />
        <View style={styles.copy}>
          <Text style={styles.message}>{state.message}</Text>
          {lastSyncedLabel ? (
            <Text style={styles.lastSynced}>{lastSyncedLabel}</Text>
          ) : null}
        </View>
        {state.action && state.actionLabel ? (
          <Pressable
            accessibilityLabel={state.accessibilityLabel ?? state.actionLabel}
            accessibilityRole="button"
            onPress={() => void state.action?.()}
            style={({ pressed }) => [
              styles.actionButton,
              { opacity: pressed ? 0.6 : 1 },
            ]}>
            <Text style={styles.actionLabel}>
              {state.actionLabel.toUpperCase()}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    outer: {
      overflow: "hidden",
    },
    banner: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderBottomColor: palette.lineStrong,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingBottom: 10,
      paddingHorizontal: 20,
    },
    signalBar: {
      alignSelf: "stretch",
      width: 2,
    },
    copy: {
      flex: 1,
      gap: 2,
      minWidth: 0,
    },
    message: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
      lineHeight: lh(13, 18),
    },
    lastSynced: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      lineHeight: lh(9, 13),
    },
    actionButton: {
      alignItems: "center",
      borderColor: palette.lineStrong,
      borderCurve: "continuous",
      borderRadius: 10,
      borderWidth: 1,
      flexShrink: 0,
      justifyContent: "center",
      minHeight: 44,
      minWidth: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    actionLabel: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
      letterSpacing: 0.4,
    },
  });
