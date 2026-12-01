import { MaterialCommunityIcons } from "@expo/vector-icons";
import { PixelRatio, StyleSheet, Text, View } from "react-native";

import { StatePanel } from "@/components/finance/state-panel";
import { Pressable } from "@/components/ui/pressable";
import type { TodaySummary } from "@/features/reminders/today-summary";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { fromLocalDateString } from "@/utils/date";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";

export type TodaySummaryCardProps = {
  loading?: boolean;
  onPressOpenReminders?: () => void;
  onPressRecord?: () => void;
  remindersEnabled?: boolean;
  summary: TodaySummary;
};

function formatLocalDateLabel(localDateKey: string): string {
  const date = fromLocalDateString(localDateKey);
  if (Number.isNaN(date.getTime())) return localDateKey;
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    weekday: "short",
  });
}

export function TodaySummaryCard({
  loading = false,
  onPressOpenReminders,
  onPressRecord,
  remindersEnabled = false,
  summary,
}: TodaySummaryCardProps) {
  const { fontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const effectiveFontScale = Math.max(fontScale, PixelRatio.getFontScale());
  const stacked = effectiveFontScale >= 1.4;

  const currency = displayCurrencyForCode(summary.baseCurrencyCode);
  const dateLabel = formatLocalDateLabel(summary.localDateKey);
  const isCacheUnavailable = !loading && !summary.isCacheComplete;

  const partialNotices = [
    summary.excludedCurrencyCount > 0
      ? `${summary.excludedCurrencyCount} ${summary.excludedCurrencyCount === 1 ? "entry" : "entries"} in ${summary.excludedCurrencies.join(", ")} excluded from ${summary.baseCurrencyCode} totals.`
      : null,
    summary.unsyncedLocalCount > 0
      ? `${summary.unsyncedLocalCount} unsynced local ${summary.unsyncedLocalCount === 1 ? "entry" : "entries"} excluded until synced.`
      : null,
  ].filter(Boolean);

  return (
    <View
      accessibilityLabel={`Today summary for ${dateLabel} in ${summary.baseCurrencyCode}`}
      style={styles.card}>
      <View style={styles.rail} />

      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>
            {`TODAY · ${dateLabel.toLocaleUpperCase()}`}
          </Text>
          <Text style={styles.currencyLabel}>
            {`${summary.baseCurrencyCode} · CONFIRMED`}
          </Text>
        </View>

        {onPressOpenReminders ? (
          <Pressable
            accessibilityLabel={
              remindersEnabled
                ? "Manage local reminders, currently active"
                : "Set up local reminders"
            }
            accessibilityRole="button"
            onPress={onPressOpenReminders}
            style={({ pressed }) => [
              styles.reminderButton,
              { opacity: pressed ? 0.62 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={remindersEnabled ? palette.income : palette.textMuted}
              name={remindersEnabled ? "bell-ring-outline" : "bell-outline"}
              size={18}
            />
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <StatePanel
          description="Checking today's confirmed transactions."
          loading
          title="Loading today's activity"
        />
      ) : isCacheUnavailable ? (
        <View style={styles.unavailableWrap}>
          <View style={[styles.metricsRow, stacked ? styles.metricsStacked : null]}>
            <View style={styles.metric}>
              <View style={styles.metricLabelRow}>
                <View
                  style={[styles.metricDot, { backgroundColor: palette.income }]}
                />
                <Text style={styles.metricLabel}>MONEY IN</Text>
              </View>
              <Text style={styles.metricValue}>—</Text>
            </View>
            <View style={styles.metric}>
              <View style={styles.metricLabelRow}>
                <View
                  style={[styles.metricDot, { backgroundColor: palette.expense }]}
                />
                <Text style={styles.metricLabel}>MONEY OUT</Text>
              </View>
              <Text style={styles.metricValue}>—</Text>
            </View>
          </View>
          <View accessibilityRole="alert" style={styles.notice}>
            <MaterialCommunityIcons
              color={palette.warning}
              name="cloud-off-outline"
              size={16}
            />
            <Text style={styles.noticeText}>
              Today&apos;s totals are unavailable because this period has not been cached offline yet.
            </Text>
          </View>
        </View>
      ) : (
        <>
          <View style={[styles.metricsRow, stacked ? styles.metricsStacked : null]}>
            <View style={styles.metric}>
              <View style={styles.metricLabelRow}>
                <View
                  style={[styles.metricDot, { backgroundColor: palette.income }]}
                />
                <Text style={styles.metricLabel}>MONEY IN</Text>
              </View>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                numberOfLines={1}
                style={styles.metricValue}>
                {formatMoney(summary.moneyIn, currency)}
              </Text>
            </View>

            <View
              style={stacked ? styles.dividerHorizontal : styles.dividerVertical}
            />

            <View style={styles.metric}>
              <View style={styles.metricLabelRow}>
                <View
                  style={[styles.metricDot, { backgroundColor: palette.expense }]}
                />
                <Text style={styles.metricLabel}>MONEY OUT</Text>
              </View>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                numberOfLines={1}
                style={styles.metricValue}>
                {formatMoney(summary.moneyOut, currency)}
              </Text>
            </View>
          </View>

          {summary.confirmedCount === 0 && !summary.hasIncompleteData ? (
            <View style={styles.emptyRow}>
              <Text style={styles.emptyCaption}>
                No confirmed entries recorded today.
              </Text>
              {onPressRecord ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={onPressRecord}
                  style={({ pressed }) => [
                    styles.recordLink,
                    { opacity: pressed ? 0.6 : 1 },
                  ]}>
                  <Text style={styles.recordLinkText}>Log entry</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {partialNotices.length > 0 ? (
            <View accessibilityRole="alert" style={styles.notice}>
              <MaterialCommunityIcons
                color={palette.warning}
                name="alert-circle-outline"
                size={16}
              />
              <Text style={styles.noticeText}>{partialNotices.join(" ")}</Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.surface,
      borderColor: palette.lineStrong,
      borderCurve: "continuous",
      borderRadius: 18,
      borderWidth: 1,
      gap: 14,
      overflow: "hidden",
      padding: 18,
      paddingLeft: 20,
      position: "relative",
    },
    rail: {
      backgroundColor: palette.accent,
      bottom: 16,
      left: 0,
      position: "absolute",
      top: 16,
      width: 2,
    },
    header: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
    },
    headerCopy: {
      flex: 1,
      gap: 3,
      minWidth: 0,
    },
    eyebrow: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.9,
    },
    currencyLabel: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
    },
    reminderButton: {
      alignItems: "center",
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 14,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      minWidth: 48,
    },
    unavailableWrap: {
      gap: 12,
    },
    metricsRow: {
      alignItems: "stretch",
      flexDirection: "row",
      gap: 12,
    },
    metricsStacked: {
      flexDirection: "column",
    },
    metric: {
      flex: 1,
      gap: 5,
      minWidth: 0,
    },
    metricLabelRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
    },
    metricDot: {
      borderRadius: 4,
      height: 7,
      width: 7,
    },
    metricLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.8,
    },
    metricValue: {
      color: palette.text,
      fontFamily: fonts.ledger,
      fontSize: fs(18),
      fontVariant: ["tabular-nums"],
      lineHeight: lh(18, 24),
    },
    dividerVertical: {
      backgroundColor: palette.line,
      width: 1,
    },
    dividerHorizontal: {
      backgroundColor: palette.line,
      height: 1,
      width: "100%",
    },
    emptyRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
    },
    emptyCaption: {
      color: palette.textMuted,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 18),
      minWidth: 0,
    },
    recordLink: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 48,
      minWidth: 48,
      paddingHorizontal: 10,
    },
    recordLinkText: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
      textDecorationLine: "underline",
    },
    notice: {
      alignItems: "flex-start",
      backgroundColor: withAlpha(palette.warning, 0.08),
      borderColor: withAlpha(palette.warning, 0.35),
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      padding: 12,
    },
    noticeText: {
      color: palette.textMuted,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
      minWidth: 0,
    },
  });
