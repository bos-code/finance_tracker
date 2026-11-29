import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { ALL_CATEGORIES } from "@/constants/categories";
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
  currency,
  onPress,
  transaction,
}: {
  currency: DisplayCurrency;
  onPress?: () => void;
  transaction: Transaction;
}) {
  const { fontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const stackAmount =
    Math.max(fontScale, PixelRatio.getFontScale(), fontScale * PixelRatio.getFontScale()) >= 1.45;
  const category = ALL_CATEGORIES[transaction.category_id];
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
      accessibilityLabel={`${transaction.note || category?.label || "Transaction"}, ${kindLabel}, ${sourceLabel}, ${formatMoney(transaction.amount, transactionCurrency)}${syncLabel ? `, sync status ${syncLabel.toLocaleLowerCase()}` : ""}`}
      accessibilityRole={onPress != null ? "button" : undefined}
      disabled={onPress == null}
      onPress={onPress}
      style={({ pressed }) => [
        styles.container,
        { opacity: pressed ? 0.62 : 1 },
      ]}>
      <View
        style={[
          styles.signal,
          {
            backgroundColor: isIncome ? palette.income : palette.expense,
          },
        ]}
      />
      <View style={styles.icon}>
        <MaterialCommunityIcons
          color={palette.textMuted}
          name={(category?.icon ?? "circle-outline") as never}
          size={19}
        />
      </View>
      <View style={[styles.copy, stackAmount ? styles.copyStacked : null]}>
        <Text numberOfLines={1} style={styles.name}>
          {transaction.note || category?.label || "Unlabelled entry"}
        </Text>
        <Text numberOfLines={2} style={styles.meta}>
          {category?.label ?? "Other"} · {sourceLabel} · {dateLabel}
          {syncLabel ? ` · ${syncLabel}` : ""}
        </Text>
        {stackAmount ? amountNode : null}
      </View>
      {!stackAmount ? amountNode : null}
    </Pressable>
  );
}

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      alignItems: "center",
      borderBottomColor: palette.line,
      borderBottomWidth: 1,
      flexDirection: "row",
      minHeight: 70,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    signal: {
      borderRadius: 2,
      height: 28,
      marginRight: 12,
      width: 3,
    },
    icon: {
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12,
      width: 24,
    },
    copy: { flex: 1, gap: 4, marginRight: 8, minWidth: 0 },
    copyStacked: { marginRight: 0 },
    name: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
    },
    meta: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.35,
    },
    amount: {
      flexShrink: 0,
      fontFamily: fonts.ledger,
      fontSize: fs(11),
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    amountStacked: {
      marginTop: 2,
      textAlign: "left",
    },
  });
