import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { resolveCategory, type Category } from "@/constants/categories";
import { formatTransactionSourceLabel } from "@/contracts/backend";
import type { Transaction } from "@/services/supabase/transaction-service";
import {
  displayCurrencyForCode,
  formatMoney,
  type DisplayCurrency,
} from "@/utils/money";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { PixelRatio, StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";

function formatEntryDate(rawDate: string) {
  const dateOnly = rawDate.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOnly);
  if (!match) {
    const fallback = new Date(rawDate);
    if (Number.isNaN(fallback.getTime())) return dateOnly;
    return fallback.toLocaleDateString("en-US", {
      day: "numeric",
      month: "short",
    });
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(year, month, day);
  if (Number.isNaN(parsed.getTime())) return dateOnly;
  return parsed.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
  });
}

export function LedgerEntryRow({
  accountName,
  categoriesById,
  currency,
  onPress,
  transaction,
}: {
  accountName?: string;
  categoriesById?: Record<string, Category>;
  currency: DisplayCurrency;
  onPress?: () => void;
  transaction: Transaction;
}) {
  const { fontScale, isDark, palette } = useTheme();
  const styles = useStyles(createStyles);
  const stackAmount =
    Math.max(
      fontScale,
      PixelRatio.getFontScale(),
      fontScale * PixelRatio.getFontScale(),
    ) >= 1.45;
  const category = resolveCategory(transaction.category_id, categoriesById);
  const transactionCurrency = displayCurrencyForCode(
    transaction.currency_code || currency.code,
  );
  const isIncome = transaction.type === "Revenue";
  const kindLabel = isIncome ? "Income" : "Outflow";
  const syncLabel = {
    conflict: "CONFLICT",
    failed: "FAILED",
    local_only: "LOCAL",
    queued: "QUEUED",
    synced: "",
    syncing: "SYNCING",
  }[transaction.sync_state];
  const sourceLabel = formatTransactionSourceLabel(transaction.source);
  const dateLabel = formatEntryDate(transaction.transaction_date);

  const amountNode = (
    <Text
      numberOfLines={1}
      style={[
        styles.amount,
        stackAmount ? styles.amountStacked : null,
        { color: isIncome ? palette.income : palette.text },
      ]}>
      {isIncome ? "+" : "−"}
      {formatMoney(transaction.amount, transactionCurrency)}
    </Text>
  );

  return (
    <Pressable
      accessibilityLabel={`${transaction.note || category.label}, ${kindLabel}, ${sourceLabel}, ${formatMoney(transaction.amount, transactionCurrency)}${syncLabel ? `, sync status ${syncLabel.toLocaleLowerCase()}` : ""}`}
      accessibilityRole={onPress != null ? "button" : undefined}
      disabled={onPress == null}
      onPress={onPress}
      style={({ pressed }) => [
        styles.container,
        { opacity: pressed ? 0.62 : 1 },
      ]}>
      <View
        style={[
          styles.iconBadge,
          {
            backgroundColor: withAlpha(
              isIncome ? palette.income : palette.action,
              isDark ? 0.2 : 0.1,
            ),
          },
        ]}>
        <MaterialCommunityIcons
          color={isIncome ? palette.income : palette.action}
          name={(category.icon || "circle-outline") as never}
          size={19}
        />
      </View>
      <View style={[styles.copy, stackAmount ? styles.copyStacked : null]}>
        <Text numberOfLines={1} style={styles.name}>
          {transaction.note || category.label}
        </Text>
        <View style={styles.metaRow}>
          {transaction.source !== "mobile_app" ? (
            <View style={styles.sourcePill}>
              <Text style={styles.sourcePillText}>{sourceLabel}</Text>
            </View>
          ) : null}
          <Text numberOfLines={2} style={styles.meta}>
            {category.label}
            {accountName ? ` · ${accountName}` : ""} · {dateLabel}
            {syncLabel ? ` · ${syncLabel}` : ""}
          </Text>
        </View>
        {stackAmount ? amountNode : null}
      </View>
      {!stackAmount ? amountNode : null}
    </Pressable>
  );
}

const createStyles = ({ isDark, palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.78),
      borderCurve: "continuous",
      borderRadius: 16,
      borderWidth: 1,
      elevation: isDark ? 0 : 1,
      flexDirection: "row",
      marginBottom: 8,
      marginHorizontal: 20,
      minHeight: 70,
      paddingHorizontal: 14,
      paddingVertical: 11,
      shadowColor: palette.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.16 : 0.04,
      shadowRadius: 6,
    },
    iconBadge: {
      alignItems: "center",
      borderCurve: "continuous",
      borderRadius: 12,
      flexShrink: 0,
      height: 40,
      justifyContent: "center",
      marginRight: 12,
      width: 40,
    },
    copy: { flex: 1, gap: 3, marginRight: 8, minWidth: 0 },
    copyStacked: { marginRight: 0 },
    name: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(14),
    },
    metaRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    sourcePill: {
      backgroundColor: withAlpha(palette.action, isDark ? 0.18 : 0.08),
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    sourcePillText: {
      color: palette.action,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(9),
      letterSpacing: 0.3,
    },
    meta: {
      color: palette.textMuted,
      flexShrink: 1,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
    amount: {
      flexShrink: 0,
      fontFamily: fonts.bodyBold,
      fontSize: fs(14),
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    amountStacked: {
      marginTop: 2,
      textAlign: "left",
    },
  });
