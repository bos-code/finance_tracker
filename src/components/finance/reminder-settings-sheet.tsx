import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { StyleSheet, Switch, Text, View } from "react-native";

import { ActionButton } from "@/components/finance/action-button";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { StatePanel } from "@/components/finance/state-panel";
import { Pressable } from "@/components/ui/pressable";
import {
  goalCadenceForHorizon,
  shiftDailyTime,
  type GoalReminderCadence,
} from "@/features/reminders/reminder-scheduler";
import { useReminders, type UseRemindersResult } from "@/hooks/use-reminders";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";

const TIME_PRESETS = ["09:00", "18:00", "20:00", "21:00"] as const;

const CADENCE_OPTIONS: { label: string; value: GoalReminderCadence }[] = [
  { label: "Auto", value: "auto" },
  { label: "Weekly", value: "weekly" },
  { label: "2 wks", value: "biweekly" },
  { label: "Monthly", value: "monthly" },
  { label: "Quarterly", value: "quarterly" },
  { label: "Off", value: "off" },
];

const CADENCE_LABELS: Record<GoalReminderCadence, string> = {
  auto: "Auto",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
  off: "Off",
  quarterly: "Quarterly",
  weekly: "Weekly",
};

export type ReminderSettingsSheetProps = {
  onClose: () => void;
  reminders?: UseRemindersResult;
  visible: boolean;
};

function ReminderSwitchRow({
  accessibilityLabel,
  description,
  disabled = false,
  label,
  onValueChange,
  value,
}: {
  accessibilityLabel: string;
  description: string;
  disabled?: boolean;
  label: string;
  onValueChange: (next: boolean) => void;
  value: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);

  return (
    <View style={[styles.toggleRow, disabled ? styles.dimmed : null]}>
      <View style={styles.toggleCopy}>
        <Text style={styles.toggleLabel}>{label}</Text>
        <Text style={styles.toggleDescription}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        ios_backgroundColor={palette.line}
        onValueChange={(next) => {
          void Haptics.selectionAsync();
          onValueChange(next);
        }}
        thumbColor={value ? palette.text : palette.textQuiet}
        trackColor={{ false: palette.line, true: palette.lineStrong }}
        value={value}
      />
    </View>
  );
}

export function ReminderSettingsSheet({
  onClose,
  reminders: externalReminders,
  visible,
}: ReminderSettingsSheetProps) {
  const internalReminders = useReminders();
  const reminders = externalReminders ?? internalReminders;
  const { palette } = useTheme();
  const styles = useStyles(createStyles);

  const {
    error,
    goals,
    loading,
    openSystemSettings,
    permissionDenied,
    permissionRevoked,
    preferences,
    refreshPermissions,
    saving,
    schedulePlan,
    setDailyEnabled,
    setDailyTime,
    setGoalCadence,
    setGoalRemindersEnabled,
    setMasterEnabled,
  } = reminders;

  const activeGoals = goals.filter(
    (goal) => goal.status === "active" && goal.completed_at == null,
  );
  const controlsDisabled = loading || saving;

  return (
    <FinanceSheet
      description="Opt-in local reminders on this device. Notifications never show monetary amounts, account names, or private notes."
      onClose={onClose}
      title="Local reminders"
      visible={visible}>
      {permissionDenied ? (
        <View accessibilityRole="alert" style={styles.permissionCard}>
          <View style={styles.permissionRail} />
          <View style={styles.permissionHeader}>
            <MaterialCommunityIcons
              color={palette.warning}
              name="bell-off-outline"
              size={20}
            />
            <Text style={styles.permissionTitle}>
              {permissionRevoked
                ? "Notification permission was turned off"
                : "Notifications are disabled in device settings"}
            </Text>
          </View>
          <Text style={styles.permissionBody}>
            Local reminders cannot be scheduled while OS notifications are blocked. Enable notifications in your device settings, then return and check again.
          </Text>
          <View style={styles.permissionActions}>
            <ActionButton
              icon="cog-outline"
              label="Open device settings"
              onPress={() => void openSystemSettings()}
            />
            <ActionButton
              icon="refresh"
              label="Check permission again"
              onPress={() => void refreshPermissions()}
              tone="quiet"
            />
          </View>
        </View>
      ) : null}

      {error ? (
        <View accessibilityRole="alert" style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <ReminderSwitchRow
        accessibilityLabel="Enable local reminders"
        description="Off by default. Permission is requested only when you turn reminders on."
        disabled={controlsDisabled}
        label="Enable local reminders"
        onValueChange={(next) => {
          void setMasterEnabled(next);
        }}
        value={preferences.enabled && !permissionDenied}
      />

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>DAILY CHECK-IN</Text>
        <ReminderSwitchRow
          accessibilityLabel="Daily spending check-in reminder"
          description="Skipped automatically on days you have already logged a confirmed entry."
          disabled={controlsDisabled || !preferences.enabled}
          label="Daily check-in"
          onValueChange={(next) => {
            void setDailyEnabled(next);
          }}
          value={preferences.dailyEnabled}
        />

        <View
          style={[
            styles.timeCard,
            !preferences.enabled || !preferences.dailyEnabled
              ? styles.dimmed
              : null,
          ]}>
          <View style={styles.timeTopRow}>
            <View style={styles.timeCopy}>
              <Text style={styles.timeLabel}>Preferred time</Text>
              <Text style={styles.timeValue}>{preferences.dailyTime}</Text>
            </View>
            <View style={styles.timeSteppers}>
              <Pressable
                accessibilityLabel="Move daily reminder 30 minutes earlier"
                accessibilityRole="button"
                disabled={
                  controlsDisabled ||
                  !preferences.enabled ||
                  !preferences.dailyEnabled
                }
                onPress={() => {
                  void Haptics.selectionAsync();
                  void setDailyTime(shiftDailyTime(preferences.dailyTime, -30));
                }}
                style={({ pressed }) => [
                  styles.stepButton,
                  { opacity: pressed ? 0.6 : 1 },
                ]}>
                <Text style={styles.stepButtonText}>-30m</Text>
              </Pressable>
              <Pressable
                accessibilityLabel="Move daily reminder 30 minutes later"
                accessibilityRole="button"
                disabled={
                  controlsDisabled ||
                  !preferences.enabled ||
                  !preferences.dailyEnabled
                }
                onPress={() => {
                  void Haptics.selectionAsync();
                  void setDailyTime(shiftDailyTime(preferences.dailyTime, 30));
                }}
                style={({ pressed }) => [
                  styles.stepButton,
                  { opacity: pressed ? 0.6 : 1 },
                ]}>
                <Text style={styles.stepButtonText}>+30m</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.chipRow}>
            {TIME_PRESETS.map((preset) => {
              const selected = preferences.dailyTime === preset;
              return (
                <Pressable
                  accessibilityLabel={`Daily reminder at ${preset}`}
                  accessibilityRole="radio"
                  accessibilityState={{
                    disabled:
                      controlsDisabled ||
                      !preferences.enabled ||
                      !preferences.dailyEnabled,
                    selected,
                  }}
                  disabled={
                    controlsDisabled ||
                    !preferences.enabled ||
                    !preferences.dailyEnabled
                  }
                  key={preset}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    void setDailyTime(preset);
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    selected ? styles.chipSelected : null,
                    { opacity: pressed ? 0.65 : 1 },
                  ]}>
                  <Text
                    style={[
                      styles.chipText,
                      selected ? styles.chipTextSelected : null,
                    ]}>
                    {preset}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>GOAL FOLLOW-UPS</Text>
        <ReminderSwitchRow
          accessibilityLabel="Enable goal follow-up reminders"
          description="Off by default. Adapts cadence to each goal's target date unless overridden below."
          disabled={controlsDisabled}
          label="Goal follow-ups"
          onValueChange={(next) => {
            void setGoalRemindersEnabled(next);
          }}
          value={preferences.goalRemindersEnabled && preferences.enabled}
        />

        {activeGoals.length === 0 ? (
          <StatePanel
            description="Create an active saving goal to customize per-goal reminder cadences."
            title="No active goals"
          />
        ) : (
          <View style={styles.goalList}>
            {activeGoals.map((goal) => {
              const override = preferences.goalOverrides[goal.id] ?? "auto";
              const resolved = goalCadenceForHorizon({
                override,
                targetDate: goal.target_date,
              });
              const autoResolved = goalCadenceForHorizon({
                targetDate: goal.target_date,
              });
              const cadenceDisabled =
                controlsDisabled ||
                !preferences.enabled ||
                !preferences.goalRemindersEnabled;

              return (
                <View
                  key={goal.id}
                  style={[
                    styles.goalCard,
                    cadenceDisabled ? styles.dimmed : null,
                  ]}>
                  <View style={styles.goalHeader}>
                    <Text numberOfLines={1} style={styles.goalTitle}>
                      {goal.title}
                    </Text>
                    <Text style={styles.goalResolved}>
                      {CADENCE_LABELS[resolved.cadence]}
                    </Text>
                  </View>
                  <Text style={styles.goalHint}>
                    {goal.target_date
                      ? `Target ${goal.target_date} · Auto: ${CADENCE_LABELS[autoResolved.cadence]}`
                      : "No target date · Auto: Off (choose a cadence to enable)"}
                  </Text>
                  <View style={styles.chipRow}>
                    {CADENCE_OPTIONS.map((option) => {
                      const selected = override === option.value;
                      return (
                        <Pressable
                          accessibilityLabel={`${goal.title} reminder cadence ${option.label}`}
                          accessibilityRole="radio"
                          accessibilityState={{
                            disabled: cadenceDisabled,
                            selected,
                          }}
                          disabled={cadenceDisabled}
                          key={option.value}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            void setGoalCadence(goal.id, option.value);
                          }}
                          style={({ pressed }) => [
                            styles.chip,
                            selected ? styles.chipSelected : null,
                            { opacity: pressed ? 0.65 : 1 },
                          ]}>
                          <Text
                            style={[
                              styles.chipText,
                              selected ? styles.chipTextSelected : null,
                            ]}>
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      <View style={styles.footerSummary}>
        <Text style={styles.footerText}>
          {schedulePlan.items.length === 0
            ? "No local reminders currently scheduled."
            : `${schedulePlan.items.length} local ${schedulePlan.items.length === 1 ? "reminder" : "reminders"} scheduled on this device.`}
        </Text>
      </View>
    </FinanceSheet>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    permissionCard: {
      backgroundColor: withAlpha(palette.warning, 0.08),
      borderColor: withAlpha(palette.warning, 0.4),
      borderCurve: "continuous",
      borderRadius: 16,
      borderWidth: 1,
      gap: 10,
      overflow: "hidden",
      padding: 16,
      paddingLeft: 18,
      position: "relative",
    },
    permissionRail: {
      backgroundColor: palette.warning,
      bottom: 14,
      left: 0,
      position: "absolute",
      top: 14,
      width: 2,
    },
    permissionHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
    },
    permissionTitle: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(13),
    },
    permissionBody: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 18),
    },
    permissionActions: {
      gap: 8,
      marginTop: 4,
    },
    errorBanner: {
      borderColor: withAlpha(palette.expense, 0.4),
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      padding: 12,
    },
    errorText: {
      color: palette.expense,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 17),
    },
    toggleRow: {
      alignItems: "center",
      borderBottomColor: palette.line,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingVertical: 10,
    },
    toggleCopy: {
      flex: 1,
      gap: 4,
      minWidth: 0,
    },
    toggleLabel: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(14),
    },
    toggleDescription: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    dimmed: {
      opacity: 0.48,
    },
    section: {
      gap: 12,
    },
    sectionLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.9,
    },
    timeCard: {
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 14,
      borderWidth: 1,
      gap: 12,
      padding: 14,
    },
    timeTopRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
    },
    timeCopy: {
      gap: 2,
    },
    timeLabel: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
    timeValue: {
      color: palette.text,
      fontFamily: fonts.ledger,
      fontSize: fs(20),
      fontVariant: ["tabular-nums"],
    },
    timeSteppers: {
      flexDirection: "row",
      gap: 8,
    },
    stepButton: {
      alignItems: "center",
      borderColor: palette.lineStrong,
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      minWidth: 56,
      paddingHorizontal: 12,
    },
    stepButtonText: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    chip: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      minWidth: 56,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chipSelected: {
      backgroundColor: palette.action,
      borderColor: palette.action,
    },
    chipText: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    chipTextSelected: {
      color: palette.onAction,
    },
    goalList: {
      gap: 12,
    },
    goalCard: {
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 14,
      borderWidth: 1,
      gap: 10,
      padding: 14,
    },
    goalHeader: {
      alignItems: "center",
      flexDirection: "row",
      gap: 8,
      justifyContent: "space-between",
    },
    goalTitle: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(14),
      minWidth: 0,
    },
    goalResolved: {
      color: palette.textMuted,
      fontFamily: fonts.ledger,
      fontSize: fs(10),
    },
    goalHint: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    footerSummary: {
      borderTopColor: palette.line,
      borderTopWidth: 1,
      paddingTop: 12,
    },
    footerText: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
  });
