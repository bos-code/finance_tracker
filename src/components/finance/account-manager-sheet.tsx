import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";

import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { Pressable } from "@/components/ui/pressable";
import { useOffline } from "@/context/offline-context";
import type {
  FinancialAccountContract,
  FinancialAccountType,
} from "@/contracts/backend";
import { useWorkspace } from "@/hooks/use-workspace";
import { backendErrorMessage } from "@/services/backend/errors";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";
import { parseAmountInput } from "@/utils/validators";

const ACCOUNT_TYPES: {
  icon: string;
  label: string;
  value: FinancialAccountType;
}[] = [
  { icon: "cash", label: "Cash", value: "cash" },
  { icon: "bank-outline", label: "Bank", value: "bank" },
  { icon: "piggy-bank-outline", label: "Savings", value: "savings" },
  { icon: "cellphone", label: "Mobile money", value: "mobile_money" },
  { icon: "credit-card-outline", label: "Card", value: "card" },
  { icon: "wallet-outline", label: "Custom", value: "custom" },
];

type Mode = "list" | "create" | "edit";

function iconForAccountType(type: FinancialAccountType) {
  return (
    ACCOUNT_TYPES.find((item) => item.value === type)?.icon ?? "wallet-outline"
  );
}

export function AccountManagerSheet({
  onClose,
  visible,
}: {
  onClose: () => void;
  visible: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { isOnline } = useOffline();
  const {
    accounts,
    activeAccount,
    archiveAccount,
    createAccount,
    selectAccount,
    updateAccount,
    workspace,
  } = useWorkspace();

  const [mode, setMode] = useState<Mode>("list");
  const [editingAccount, setEditingAccount] =
    useState<FinancialAccountContract | null>(null);
  const [name, setName] = useState("");
  const [accountType, setAccountType] =
    useState<FinancialAccountType>("bank");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [setDefault, setSetDefault] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible && !prevVisible) {
    setPrevVisible(true);
    setMode("list");
    setEditingAccount(null);
    setFormError(null);
  } else if (!visible && prevVisible) {
    setPrevVisible(false);
  }

  const openCreate = () => {
    setMode("create");
    setEditingAccount(null);
    setName("");
    setAccountType("bank");
    setOpeningBalance("0");
    setSetDefault(false);
    setFormError(null);
  };

  const openEdit = (account: FinancialAccountContract) => {
    setMode("edit");
    setEditingAccount(account);
    setName(account.name);
    setAccountType(account.account_type);
    setOpeningBalance(String(account.opening_balance ?? 0));
    setSetDefault(account.is_default);
    setFormError(null);
  };

  const handleSelect = async (accountId: string) => {
    void Haptics.selectionAsync();
    await selectAccount(accountId);
    onClose();
  };

  const handleSave = async () => {
    if (!isOnline) {
      setFormError("Reconnect to create or update accounts.");
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Enter an account name.");
      return;
    }

    const parsedBalance = parseAmountInput(openingBalance.trim() || "0", {
      allowZero: true,
    });
    if (!parsedBalance.ok) {
      setFormError(parsedBalance.message);
      return;
    }

    setIsSaving(true);
    setFormError(null);
    try {
      if (mode === "create") {
        await createAccount({
          accountType,
          currencyCode: workspace?.default_currency,
          name: trimmed,
          openingBalance: parsedBalance.value,
          setDefault,
        });
      } else if (mode === "edit" && editingAccount) {
        await updateAccount({
          accountId: editingAccount.id,
          accountType,
          name: trimmed,
          openingBalance: parsedBalance.value,
          setDefault: setDefault || undefined,
        });
      }
      setMode("list");
      setEditingAccount(null);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : backendErrorMessage(error),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchive = (account: FinancialAccountContract) => {
    if (!isOnline) {
      setFormError("Reconnect to archive an account.");
      return;
    }
    if (accounts.length <= 1) {
      setFormError("You must keep at least one active account.");
      return;
    }
    Alert.alert(
      `Archive "${account.name}"?`,
      "Existing ledger entries remain intact, and new entries will stop using this account.",
      [
        { style: "cancel", text: "Cancel" },
        {
          style: "destructive",
          text: "Archive",
          onPress: async () => {
            setIsSaving(true);
            setFormError(null);
            try {
              await archiveAccount(account.id);
              setMode("list");
              setEditingAccount(null);
            } catch (error) {
              setFormError(
                error instanceof Error
                  ? error.message
                  : backendErrorMessage(error),
              );
            } finally {
              setIsSaving(false);
            }
          },
        },
      ],
    );
  };

  const title =
    mode === "create"
      ? "New account"
      : mode === "edit"
        ? "Edit account"
        : "Accounts";
  const description =
    mode === "list"
      ? "Choose which account new entries post to, or manage balances and names."
      : "Accounts belong to your workspace and preserve historical entry ownership.";

  return (
    <FinanceSheet
      description={description}
      onClose={onClose}
      title={title}
      visible={visible}>
      {formError ? (
        <View accessibilityRole="alert" style={styles.errorBanner}>
          <MaterialCommunityIcons
            color={palette.expense}
            name="alert-circle-outline"
            size={17}
          />
          <Text style={styles.errorText}>{formError}</Text>
        </View>
      ) : null}

      {mode === "list" ? (
        <>
          <View style={styles.accountList}>
            {accounts.map((account) => {
              const selected = activeAccount?.id === account.id;
              const accountCurrency = displayCurrencyForCode(
                account.currency_code,
              );
              return (
                <View
                  key={account.id}
                  style={[
                    styles.accountRow,
                    selected ? styles.accountRowSelected : null,
                  ]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => void handleSelect(account.id)}
                    style={({ pressed }) => [
                      styles.accountMain,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}>
                    <View style={styles.accountIcon}>
                      <MaterialCommunityIcons
                        color={selected ? palette.action : palette.textMuted}
                        name={iconForAccountType(account.account_type) as never}
                        size={19}
                      />
                    </View>
                    <View style={styles.accountCopy}>
                      <View style={styles.accountTitleRow}>
                        <Text numberOfLines={1} style={styles.accountName}>
                          {account.name}
                        </Text>
                        {account.is_default ? (
                          <View style={styles.defaultBadge}>
                            <Text style={styles.defaultBadgeText}>DEFAULT</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.accountMeta}>
                        {account.currency_code} · Opening{" "}
                        {formatMoney(
                          account.opening_balance ?? 0,
                          accountCurrency,
                        )}
                      </Text>
                    </View>
                    {selected ? (
                      <MaterialCommunityIcons
                        color={palette.action}
                        name="check-circle"
                        size={20}
                      />
                    ) : null}
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Edit ${account.name}`}
                    accessibilityRole="button"
                    onPress={() => openEdit(account)}
                    style={({ pressed }) => [
                      styles.editIconButton,
                      { opacity: pressed ? 0.56 : 1 },
                    ]}>
                    <MaterialCommunityIcons
                      color={palette.textMuted}
                      name="pencil-outline"
                      size={18}
                    />
                  </Pressable>
                </View>
              );
            })}
          </View>

          <ActionButton
            disabled={!isOnline}
            icon="plus"
            label={isOnline ? "Add account" : "Reconnect to add account"}
            onPress={openCreate}
          />
        </>
      ) : (
        <>
          <FinanceField
            autoFocus
            label="Account name"
            maxLength={80}
            onChangeText={setName}
            placeholder="e.g. GTBank Current, PiggyVest, Cash"
            value={name}
          />

          <View style={styles.typeBlock}>
            <Text style={styles.sectionLabel}>ACCOUNT TYPE</Text>
            <View style={styles.typeGrid}>
              {ACCOUNT_TYPES.map((option) => {
                const selected = accountType === option.value;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={option.value}
                    onPress={() => {
                      setAccountType(option.value);
                      void Haptics.selectionAsync();
                    }}
                    style={({ pressed }) => [
                      styles.typeChip,
                      selected ? styles.typeChipSelected : null,
                      { opacity: pressed ? 0.62 : 1 },
                    ]}>
                    <MaterialCommunityIcons
                      color={selected ? palette.onPrimary : palette.textMuted}
                      name={option.icon as never}
                      size={15}
                    />
                    <Text
                      style={[
                        styles.typeChipText,
                        selected ? styles.typeChipTextSelected : null,
                      ]}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <FinanceField
            keyboardType="decimal-pad"
            label={`Opening balance (${editingAccount?.currency_code ?? workspace?.default_currency ?? "USD"})`}
            onChangeText={setOpeningBalance}
            placeholder="0.00"
            value={openingBalance}
          />

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: setDefault }}
            onPress={() => setSetDefault((prev) => !prev)}
            style={styles.defaultToggle}>
            <MaterialCommunityIcons
              color={setDefault ? palette.action : palette.textQuiet}
              name={
                setDefault ? "checkbox-marked" : "checkbox-blank-outline"
              }
              size={22}
            />
            <View style={styles.defaultToggleCopy}>
              <Text style={styles.defaultToggleTitle}>
                Use as default workspace account
              </Text>
              <Text style={styles.defaultToggleDesc}>
                Selected automatically when resetting or signing back in.
              </Text>
            </View>
          </Pressable>

          <ActionButton
            disabled={!isOnline || !name.trim()}
            icon="content-save-outline"
            label={mode === "create" ? "Create account" : "Save changes"}
            loading={isSaving}
            onPress={() => void handleSave()}
          />

          {mode === "edit" && editingAccount && accounts.length > 1 ? (
            <ActionButton
              disabled={isSaving || !isOnline}
              icon="archive-outline"
              label="Archive account"
              onPress={() => handleArchive(editingAccount)}
              tone="danger"
            />
          ) : null}

          <ActionButton
            disabled={isSaving}
            label="Back to accounts"
            onPress={() => {
              setMode("list");
              setEditingAccount(null);
              setFormError(null);
            }}
            tone="quiet"
          />
        </>
      )}
    </FinanceSheet>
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
    accountList: { gap: 10 },
    accountRow: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      minHeight: 68,
      overflow: "hidden",
    },
    accountRowSelected: {
      borderColor: palette.action,
    },
    accountMain: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 12,
      minWidth: 0,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    accountIcon: {
      alignItems: "center",
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    accountCopy: { flex: 1, gap: 4, minWidth: 0 },
    accountTitleRow: { alignItems: "center", flexDirection: "row", gap: 8 },
    accountName: {
      color: palette.text,
      flexShrink: 1,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(14),
    },
    defaultBadge: {
      borderColor: palette.lineStrong,
      borderRadius: 6,
      borderWidth: 1,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    defaultBadgeText: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(7),
      letterSpacing: 0.6,
    },
    accountMeta: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.4,
    },
    editIconButton: {
      alignItems: "center",
      borderLeftColor: palette.line,
      borderLeftWidth: 1,
      justifyContent: "center",
      minHeight: 68,
      width: 50,
    },
    typeBlock: { gap: 10 },
    sectionLabel: {
      color: palette.textMuted,
      fontFamily: fonts.ledger,
      fontSize: fs(10),
      letterSpacing: 0.8,
    },
    typeGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    typeChip: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      minHeight: 42,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    typeChipSelected: {
      backgroundColor: palette.text,
      borderColor: palette.text,
    },
    typeChipText: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
    },
    typeChipTextSelected: { color: palette.onPrimary },
    defaultToggle: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      padding: 14,
    },
    defaultToggleCopy: { flex: 1, gap: 2, minWidth: 0 },
    defaultToggleTitle: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
    },
    defaultToggleDesc: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
  });
