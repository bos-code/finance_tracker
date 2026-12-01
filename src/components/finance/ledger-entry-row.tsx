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
  const { fontScale, palette } = useTheme();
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
          styles.signal,
          {
            backgroundColor: isIncome ? palette.income : palette.expense,
          },
        ]}
      />
      <View style={styles.icon}>
        <MaterialCommunityIcons
          color={palette.textMuted}
          name={(category.icon || "circle-outline") as never}
          size={19}
        />
      </View>
      <View style={[styles.copy, stackAmount ? styles.copyStacked : null]}>
        <Text numberOfLines={1} style={styles.name}>
          {transaction.note || category.label}
        </Text>
        <View style={styles.metaRow}>
          <View style={styles.sourcePill}>
            <Text style={styles.sourcePillText}>{sourceLabel}</Text>
          </View>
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
    copy: { flex: 1, gap: 5, marginRight: 8, minWidth: 0 },
    copyStacked: { marginRight: 0 },
    name: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
    },
    metaRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    sourcePill: {
      borderColor: palette.lineStrong,
      borderRadius: 6,
      borderWidth: 1,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    sourcePillText: {
      color: palette.textMuted,
      fontFamily: fonts.ledger,
      fontSize: fs(7),
      letterSpacing: 0.45,
      textTransform: "uppercase",
    },
    meta: {
      color: palette.textQuiet,
      flexShrink: 1,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.35,
    },
    amount: {
      flexShrink: 0,
      fontFamily: fonts.ledgerBold,
      fontSize: fs(11),
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    amountStacked: {
      marginTop: 2,
      textAlign: "left",
    },
  });
