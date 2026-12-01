import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";

import { ReceiptSheet } from "@/components/attachments/receipt-sheet";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { Pressable } from "@/components/ui/pressable";
import { resolveCategory } from "@/constants/categories";
import { useOffline } from "@/context/offline-context";
import {
  formatTransactionSourceLabel,
  type TransactionType,
} from "@/contracts/backend";
import {
  useDeleteTransaction,
  useUpdateTransaction,
} from "@/hooks/use-transactions";
import { useWorkspace } from "@/hooks/use-workspace";
import { backendErrorMessage } from "@/services/backend/errors";
import type { Transaction } from "@/services/supabase/transaction-service";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";
import { parseAmountInput, validateExchangeRate } from "@/utils/validators";

function isIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

export function TransactionDetailSheet({
  onClose,
  onDeleted,
  transaction,
  visible,
}: {
  onClose: () => void;
  onDeleted?: (deletedTransaction: Transaction) => void;
  transaction: Transaction | null;
  visible: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { isOnline } = useOffline();
  const { accounts, categoriesById, categoriesForType, workspace } =
    useWorkspace();
  const updateMutation = useUpdateTransaction();
  const deleteMutation = useDeleteTransaction();

  const [editing, setEditing] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeTransaction, setActiveTransaction] =
    useState<Transaction | null>(transaction);

  const [type, setType] = useState<TransactionType>("Expenditure");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [exchangeRate, setExchangeRate] = useState("1");

  const resetKey = `${visible}:${transaction?.id ?? ""}:${transaction?.revision ?? ""}`;
  const [prevResetKey, setPrevResetKey] = useState(resetKey);
  if (prevResetKey !== resetKey) {
    setPrevResetKey(resetKey);
    setActiveTransaction(transaction);
    setEditing(false);
    setReceiptOpen(false);
    setErrorMessage(null);
    if (transaction) {
      setType(transaction.type);
      setAmount(String(transaction.amount));
      setNote(transaction.note ?? "");
      setDate(transaction.transaction_date.slice(0, 10));
      setCategoryId(transaction.category_id);
      setAccountId(transaction.account_id);
      setExchangeRate(String(transaction.exchange_rate ?? 1));
    }
  }

  const displayed = activeTransaction ?? transaction;
  const editCategories = useMemo(
    () => categoriesForType(type),
    [categoriesForType, type],
  );

  if (!displayed) {
    return null;
  }

  const category = resolveCategory(displayed.category_id, categoriesById);
  const account = accounts.find((item) => item.id === displayed.account_id);
  const sourceLabel = formatTransactionSourceLabel(displayed.source);
  const txCurrency = displayCurrencyForCode(displayed.currency_code);
  const baseCurrency = displayCurrencyForCode(
    displayed.base_currency_code || workspace?.default_currency || "USD",
  );
  const isIncome = displayed.type === "Revenue";
  const needsFx =
    displayed.currency_code !==
    (displayed.base_currency_code || workspace?.default_currency);

  const startEdit = () => {
    setType(displayed.type);
    setAmount(String(displayed.amount));
    setNote(displayed.note ?? "");
    setDate(displayed.transaction_date.slice(0, 10));
    setCategoryId(displayed.category_id);
    setAccountId(displayed.account_id);
    setExchangeRate(String(displayed.exchange_rate ?? 1));
    setErrorMessage(null);
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    const parsedAmount = parseAmountInput(amount);
    if (!parsedAmount.ok) {
      setErrorMessage(parsedAmount.message);
      return;
    }
    if (!isIsoDate(date)) {
      setErrorMessage("Use YYYY-MM-DD for the transaction date.");
      return;
    }
    const rateCheck = validateExchangeRate({
      baseCurrencyCode: displayed.base_currency_code,
      currencyCode: displayed.currency_code,
      exchangeRate,
    });
    if (!rateCheck.ok) {
      setErrorMessage(rateCheck.message);
      return;
    }
    const chosenCategory = editCategories.some((c) => c.id === categoryId)
      ? categoryId
      : (editCategories[0]?.id ?? "uncategorized");

    setErrorMessage(null);
    try {
      const updated = await updateMutation.mutateAsync({
        current: displayed,
        patch: {
          account_id: accountId || displayed.account_id,
          amount: parsedAmount.value,
          category_id: chosenCategory,
          exchange_rate: rateCheck.value,
          note: note.trim(),
          transaction_date: date.trim(),
          type,
        },
      });
      setActiveTransaction(updated);
      setEditing(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : backendErrorMessage(error),
      );
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      "Delete transaction?",
      "You can undo this immediately from the ledger if deleted by mistake.",
      [
        { style: "cancel", text: "Cancel" },
        {
          style: "destructive",
          text: "Delete",
          onPress: async () => {
            setErrorMessage(null);
            try {
              const deleted = await deleteMutation.mutateAsync(displayed);
              onDeleted?.(deleted);
              onClose();
            } catch (error) {
              setErrorMessage(
                error instanceof Error
                  ? error.message
                  : backendErrorMessage(error),
              );
            }
          },
        },
      ],
    );
  };

  const syncBadgeLabel = {
    conflict: "CONFLICT",
    failed: "SYNC FAILED",
    local_only: "LOCAL",
    queued: "QUEUED",
    synced: "SYNCED",
    syncing: "SYNCING",
  }[displayed.sync_state];

  return (
    <>
      <FinanceSheet
        description={
          editing
            ? "Edit this entry's details. Changes queue safely if you are offline."
            : `${category.label} · ${displayed.transaction_date}`
        }
        onClose={onClose}
        title={editing ? "Edit transaction" : "Transaction detail"}
        visible={visible && !receiptOpen}>
        {errorMessage ? (
          <View accessibilityRole="alert" style={styles.errorBanner}>
            <MaterialCommunityIcons
              color={palette.expense}
              name="alert-circle-outline"
              size={17}
            />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {!editing ? (
          <>
            <View style={styles.heroCard}>
              <View style={styles.pillRow}>
                <View style={styles.sourcePill}>
                  <Text style={styles.sourcePillText}>{sourceLabel}</Text>
                </View>
                <View style={styles.syncPill}>
                  <Text style={styles.syncPillText}>{syncBadgeLabel}</Text>
                </View>
              </View>

              <Text
                style={[
                  styles.amountHero,
                  { color: isIncome ? palette.income : palette.text },
                ]}>
                {isIncome ? "+" : "−"}
                {formatMoney(displayed.amount, txCurrency)}
              </Text>

              {displayed.currency_code !== displayed.base_currency_code ? (
                <Text style={styles.convertedMeta}>
                  ≈ {formatMoney(displayed.base_amount, baseCurrency)} base (rate{" "}
                  {displayed.exchange_rate})
                </Text>
              ) : null}

              <Text style={styles.noteHero}>
                {displayed.note || category.label}
              </Text>
            </View>

            <View style={styles.metaList}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>TYPE</Text>
                <Text style={styles.metaValue}>
                  {isIncome ? "Income" : "Outflow"}
                </Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>CATEGORY</Text>
                <View style={styles.categoryInline}>
                  <MaterialCommunityIcons
                    color={category.color}
                    name={category.icon as never}
                    size={16}
                  />
                  <Text style={styles.metaValue}>{category.label}</Text>
                </View>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>ACCOUNT</Text>
                <Text style={styles.metaValue}>
                  {account?.name ?? "Default account"}
                </Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>DATE</Text>
                <Text style={styles.metaValue}>
                  {displayed.transaction_date}
                </Text>
              </View>
              <View style={[styles.metaRow, styles.metaRowLast]}>
                <Text style={styles.metaLabel}>SOURCE</Text>
                <Text style={styles.metaValue}>
                  {sourceLabel} · Rev {displayed.revision}
                </Text>
              </View>
            </View>

            <ActionButton
              icon="paperclip"
              label={
                displayed.sync_state === "synced"
                  ? "Receipt vault"
                  : isOnline
                    ? "Receipt vault (waits for sync)"
                    : "Receipt vault (offline)"
              }
              onPress={() => setReceiptOpen(true)}
            />

            <ActionButton
              disabled={updateMutation.isPending || deleteMutation.isPending}
              icon="pencil-outline"
              label="Edit transaction"
              onPress={startEdit}
              tone="quiet"
            />

            <ActionButton
              disabled={updateMutation.isPending || deleteMutation.isPending}
              icon="trash-can-outline"
              label="Delete transaction"
              loading={deleteMutation.isPending}
              onPress={confirmDelete}
              tone="danger"
            />
          </>
        ) : (
          <>
            <View style={styles.typeRow}>
              {(["Expenditure", "Revenue"] as const).map((option) => {
                const selected = type === option;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={option}
                    onPress={() => {
                      setType(option);
                      const nextList = categoriesForType(option);
                      if (!nextList.some((cat) => cat.id === categoryId)) {
                        setCategoryId(nextList[0]?.id ?? "uncategorized");
                      }
                      void Haptics.selectionAsync();
                    }}
                    style={({ pressed }) => [
                      styles.typeChip,
                      selected ? styles.typeChipSelected : null,
                      { opacity: pressed ? 0.62 : 1 },
                    ]}>
                    <Text
                      style={[
                        styles.typeChipText,
                        selected ? styles.typeChipTextSelected : null,
                      ]}>
                      {option === "Revenue" ? "Income" : "Outflow"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <FinanceField
              keyboardType="decimal-pad"
              label={`Amount (${displayed.currency_code})`}
              onChangeText={setAmount}
              placeholder="0.00"
              value={amount}
            />

            <FinanceField
              label="Date"
              onChangeText={setDate}
              placeholder="YYYY-MM-DD"
              value={date}
            />

            {needsFx ? (
              <FinanceField
                keyboardType="decimal-pad"
                label={`Exchange rate (${displayed.currency_code} to ${displayed.base_currency_code})`}
                onChangeText={setExchangeRate}
                placeholder="1"
                value={exchangeRate}
              />
            ) : null}

            <FinanceField
              label="Note"
              multiline
              onChangeText={setNote}
              placeholder="Add context"
              value={note}
            />

            {accounts.length > 0 ? (
              <View style={styles.pickerSection}>
                <Text style={styles.sectionLabel}>ACCOUNT</Text>
                <ScrollView
                  contentContainerStyle={styles.chipRow}
                  horizontal
                  showsHorizontalScrollIndicator={false}>
                  {accounts.map((item) => {
                    const selected = accountId === item.id;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        key={item.id}
                        onPress={() => setAccountId(item.id)}
                        style={({ pressed }) => [
                          styles.optionChip,
                          selected ? styles.optionChipSelected : null,
                          { opacity: pressed ? 0.64 : 1 },
                        ]}>
                        <Text
                          style={[
                            styles.optionChipText,
                            selected ? styles.optionChipTextSelected : null,
                          ]}>
                          {item.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            <View style={styles.pickerSection}>
              <Text style={styles.sectionLabel}>CATEGORY</Text>
              <View style={styles.categoryWrap}>
                {editCategories.map((item) => {
                  const selected = categoryId === item.id;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={item.id}
                      onPress={() => setCategoryId(item.id)}
                      style={({ pressed }) => [
                        styles.optionChip,
                        selected ? styles.optionChipSelected : null,
                        { opacity: pressed ? 0.64 : 1 },
                      ]}>
                      <MaterialCommunityIcons
                        color={selected ? palette.onPrimary : item.color}
                        name={item.icon as never}
                        size={15}
                      />
                      <Text
                        style={[
                          styles.optionChipText,
                          selected ? styles.optionChipTextSelected : null,
                        ]}>
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <ActionButton
              icon="content-save-outline"
              label="Save changes"
              loading={updateMutation.isPending}
              onPress={() => void handleSaveEdit()}
            />

            <ActionButton
              disabled={updateMutation.isPending}
              label="Cancel"
              onPress={() => {
                setEditing(false);
                setErrorMessage(null);
              }}
              tone="quiet"
            />
          </>
        )}
      </FinanceSheet>

      <ReceiptSheet
        onClose={() => setReceiptOpen(false)}
        transaction={displayed}
        visible={visible && receiptOpen}
      />
    </>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    errorBanner: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.expense, 0.08),
      borderColor: withAlpha(palette.expense, 0.35),
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      padding: 12,
    },
    errorText: {
      color: palette.expense,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 17),
    },
    heroCard: {
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.lineStrong,
      borderRadius: 18,
      borderWidth: 1,
      gap: 8,
      padding: 16,
    },
    pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    sourcePill: {
      borderColor: palette.lineStrong,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    sourcePillText: {
      color: palette.textMuted,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    syncPill: {
      borderColor: palette.line,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    syncPillText: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.6,
    },
    amountHero: {
      fontFamily: fonts.ledgerBold,
      fontSize: fs(28),
      fontVariant: ["tabular-nums"],
      marginTop: 4,
    },
    convertedMeta: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
    },
    noteHero: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(14),
      lineHeight: lh(14, 20),
    },
    metaList: {
      borderColor: palette.line,
      borderRadius: 16,
      borderWidth: 1,
      overflow: "hidden",
    },
    metaRow: {
      alignItems: "center",
      borderBottomColor: palette.line,
      borderBottomWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    metaRowLast: { borderBottomWidth: 0 },
    metaLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.7,
    },
    metaValue: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    categoryInline: { alignItems: "center", flexDirection: "row", gap: 6 },
    typeRow: { flexDirection: "row", gap: 10 },
    typeChip: {
      alignItems: "center",
      borderColor: palette.lineStrong,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      justifyContent: "center",
      minHeight: 46,
    },
    typeChipSelected: {
      backgroundColor: palette.text,
      borderColor: palette.text,
    },
    typeChipText: {
      color: palette.textMuted,
      fontFamily: fonts.bodyBold,
      fontSize: fs(12),
    },
    typeChipTextSelected: { color: palette.onPrimary },
    pickerSection: { gap: 8 },
    sectionLabel: {
      color: palette.textMuted,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.8,
    },
    chipRow: { gap: 8 },
    categoryWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    optionChip: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    optionChipSelected: {
      backgroundColor: palette.text,
      borderColor: palette.text,
    },
    optionChipText: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
    },
    optionChipTextSelected: { color: palette.onPrimary },
  });
