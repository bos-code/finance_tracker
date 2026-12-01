import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router, type Href } from "expo-router";
import { useMemo, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { PageHeading } from "@/components/finance/page-heading";
import { SegmentedControl } from "@/components/finance/segmented-control";
import { StatePanel } from "@/components/finance/state-panel";
import { SummaryRail } from "@/components/finance/summary-rail";
import { Pressable } from "@/components/ui/pressable";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import {
  buildAccountReconciliationSummary,
  detectTransferHints,
  type TransferCandidateEntry,
} from "@/features/imports";
import {
  useExistingTransactionsForImport,
  useReconciliationLinks,
  useStatementImportRows,
  useStatementImportRowsForAccount,
  useStatementImports,
} from "@/hooks/use-statement-imports";
import { useWorkspace } from "@/hooks/use-workspace";
import { ROUTES } from "@/navigation/route-names";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";

type ReconciliationTab = "statement_gaps" | "ledger_gaps" | "matched";

const TAB_OPTIONS: { label: string; value: ReconciliationTab }[] = [
  { label: "Statement gaps", value: "statement_gaps" },
  { label: "Ledger gaps", value: "ledger_gaps" },
  { label: "Matched", value: "matched" },
];

export function ReconciliationScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { accounts, activeAccount, workspace } = useWorkspace();

  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    () => activeAccount?.id ?? accounts[0]?.id ?? "",
  );
  const effectiveAccount = useMemo(
    () =>
      accounts.find((a) => a.id === selectedAccountId) ??
      activeAccount ??
      accounts[0] ??
      null,
    [accounts, activeAccount, selectedAccountId],
  );
  const accountId = effectiveAccount?.id ?? "";
  const accountCurrency = useMemo(
    () =>
      displayCurrencyForCode(
        effectiveAccount?.currency_code ?? workspace?.default_currency ?? "USD",
      ),
    [effectiveAccount?.currency_code, workspace?.default_currency],
  );

  const importsQuery = useStatementImports(accountId || undefined);
  const [selectedImportId, setSelectedImportId] = useState<string>("all");
  const imports = useMemo(() => importsQuery.data ?? [], [importsQuery.data]);
  const selectedImport = useMemo(
    () =>
      selectedImportId === "all"
        ? null
        : (imports.find((imp) => imp.id === selectedImportId) ?? null),
    [imports, selectedImportId],
  );

  const accountRowsQuery = useStatementImportRowsForAccount(accountId || null);
  const importRowsQuery = useStatementImportRows(selectedImport?.id ?? null);
  const statementRows = useMemo(
    () =>
      selectedImport
        ? (importRowsQuery.data ?? [])
        : (accountRowsQuery.data ?? []),
    [accountRowsQuery.data, importRowsQuery.data, selectedImport],
  );

  const linksQuery = useReconciliationLinks(selectedImport?.id ?? undefined);
  const accountTxQuery = useExistingTransactionsForImport(accountId || undefined);
  const workspaceTxQuery = useExistingTransactionsForImport(undefined);

  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [activeTab, setActiveTab] =
    useState<ReconciliationTab>("statement_gaps");

  const summary = useMemo(
    () =>
      buildAccountReconciliationSummary({
        accountId,
        ledgerTransactions: accountTxQuery.data ?? [],
        periodEnd: customEnd.trim() || undefined,
        periodStart: customStart.trim() || undefined,
        reconciliationLinks: linksQuery.data ?? [],
        statementRows,
      }),
    [
      accountId,
      accountTxQuery.data,
      customEnd,
      customStart,
      linksQuery.data,
      statementRows,
    ],
  );

  const transferHints = useMemo(() => {
    const candidates: TransferCandidateEntry[] = (workspaceTxQuery.data ?? []).map(
      (tx) => ({
        accountId: tx.account_id,
        amount: tx.amount,
        currencyCode: tx.currency_code,
        id: tx.id,
        narration: tx.note,
        source: tx.source,
        transactionDate: tx.transaction_date,
        type: tx.type,
      }),
    );
    return detectTransferHints(candidates);
  }, [workspaceTxQuery.data]);

  const isLoading =
    importsQuery.isLoading ||
    accountRowsQuery.isLoading ||
    accountTxQuery.isLoading;

  return (
    <Screen backgroundColor={palette.canvas} className="px-0">
      <SignalThreads intensity="quiet" />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 48 + insets.bottom },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            colors={[palette.textMuted]}
            onRefresh={() => {
              void importsQuery.refetch();
              void accountRowsQuery.refetch();
              void accountTxQuery.refetch();
              void linksQuery.refetch();
            }}
            refreshing={
              importsQuery.isRefetching ||
              accountRowsQuery.isRefetching ||
              accountTxQuery.isRefetching
            }
            tintColor={palette.textMuted}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.backButton,
              { opacity: pressed ? 0.58 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="arrow-left"
              size={18}
            />
            <Text style={styles.backLabel}>BACK</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Import statement"
            accessibilityRole="button"
            onPress={() => router.push(ROUTES.IMPORTS as Href)}
            style={({ pressed }) => [
              styles.backButton,
              { opacity: pressed ? 0.58 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.action}
              name="file-upload-outline"
              size={16}
            />
            <Text style={[styles.backLabel, { color: palette.action }]}>
              IMPORT
            </Text>
          </Pressable>
        </View>

        <PageHeading
          description="Compare bank statement lines against ledger entries strictly inside the covered statement interval."
          eyebrow="LEDGER / RECONCILIATION"
          title="Reconciliation"
        />

        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>ACCOUNT</Text>
          <ScrollView
            contentContainerStyle={styles.chipRow}
            horizontal
            showsHorizontalScrollIndicator={false}>
            {accounts.map((acc) => {
              const selected = acc.id === accountId;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={acc.id}
                  onPress={() => {
                    setSelectedAccountId(acc.id);
                    setSelectedImportId("all");
                    void Haptics.selectionAsync();
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    selected ? styles.chipSelected : null,
                    { opacity: pressed ? 0.62 : 1 },
                  ]}>
                  <Text
                    style={[
                      styles.chipText,
                      selected ? styles.chipTextSelected : null,
                    ]}>
                    {acc.name} · {acc.currency_code}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {imports.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>STATEMENT SCOPE</Text>
            <ScrollView
              contentContainerStyle={styles.chipRow}
              horizontal
              showsHorizontalScrollIndicator={false}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedImportId("all")}
                style={({ pressed }) => [
                  styles.chip,
                  selectedImportId === "all" ? styles.chipSelected : null,
                  { opacity: pressed ? 0.62 : 1 },
                ]}>
                <Text
                  style={[
                    styles.chipText,
                    selectedImportId === "all" ? styles.chipTextSelected : null,
                  ]}>
                  All imports ({imports.length})
                </Text>
              </Pressable>
              {imports.map((imp) => {
                const selected = imp.id === selectedImportId;
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={imp.id}
                    onPress={() => setSelectedImportId(imp.id)}
                    style={({ pressed }) => [
                      styles.chip,
                      selected ? styles.chipSelected : null,
                      { opacity: pressed ? 0.62 : 1 },
                    ]}>
                    <Text
                      style={[
                        styles.chipText,
                        selected ? styles.chipTextSelected : null,
                      ]}>
                      {imp.file_name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.periodCard}>
          <Text style={styles.sectionLabel}>
            COVERED STATEMENT INTERVAL{" "}
            {summary.periodStart && summary.periodEnd
              ? `(${summary.periodStart} TO ${summary.periodEnd})`
              : "(NONE YET)"}
          </Text>
          <View style={styles.periodInputs}>
            <View style={styles.periodFieldWrap}>
              <FinanceField
                label="Start override"
                onChangeText={setCustomStart}
                placeholder={summary.periodStart || "YYYY-MM-DD"}
                value={customStart}
              />
            </View>
            <View style={styles.periodFieldWrap}>
              <FinanceField
                label="End override"
                onChangeText={setCustomEnd}
                placeholder={summary.periodEnd || "YYYY-MM-DD"}
                value={customEnd}
              />
            </View>
          </View>
          {summary.outsidePeriodExcludedCount > 0 ? (
            <Text style={styles.scopeHint}>
              {summary.outsidePeriodExcludedCount} ledger{" "}
              {summary.outsidePeriodExcludedCount === 1 ? "entry" : "entries"}{" "}
              outside [{summary.periodStart}..{summary.periodEnd}] excluded so
              out-of-period transactions are never flagged as discrepancies.
            </Text>
          ) : null}
        </View>

        <SummaryRail
          items={[
            {
              label: "MATCHED",
              tone: "income",
              value: String(summary.matchedCount),
            },
            {
              label: "STMT GAPS",
              tone:
                summary.unmatchedStatementRows.length > 0
                  ? "expense"
                  : "default",
              value: String(summary.unmatchedStatementRows.length),
            },
            {
              label: "LEDGER GAPS",
              tone:
                summary.unmatchedLedgerTransactions.length > 0
                  ? "expense"
                  : "default",
              value: String(summary.unmatchedLedgerTransactions.length),
            },
          ]}
        />

        {transferHints.length > 0 ? (
          <View style={styles.transferNotice}>
            <MaterialCommunityIcons
              color={palette.signalCyan}
              name="swap-horizontal-circle-outline"
              size={18}
            />
            <Text style={styles.transferNoticeText}>
              {transferHints.length} potential internal transfer pair
              {transferHints.length === 1 ? "" : "s"} detected across owned
              accounts (±2 days, review only).
            </Text>
          </View>
        ) : null}

        {isLoading ? (
          <StatePanel
            description="Comparing statement rows and ledger transactions inside the covered interval."
            loading
            title="Computing reconciliation"
          />
        ) : statementRows.length === 0 ? (
          <StatePanel
            actionLabel="Import statement"
            description="Import a bank statement for this account to inspect matched rows and gaps inside its covered date range."
            onAction={() => router.push(ROUTES.IMPORTS as Href)}
            title="No statement rows yet"
          />
        ) : (
          <>
            <SegmentedControl
              accessibilityLabel="Reconciliation category"
              onChange={setActiveTab}
              options={TAB_OPTIONS}
              value={activeTab}
            />

            {activeTab === "statement_gaps" ? (
              summary.unmatchedStatementRows.length === 0 ? (
                <StatePanel
                  description="Every non-skipped statement line in this scope is matched or committed to the ledger."
                  title="No unmatched statement rows"
                />
              ) : (
                <View style={styles.list}>
                  {summary.unmatchedStatementRows.map((row) => (
                    <View key={row.id} style={styles.itemCard}>
                      <View style={styles.itemTop}>
                        <Text style={styles.itemDate}>
                          {row.transaction_date} · {row.match_status.toUpperCase()}
                        </Text>
                        <Text
                          style={[
                            styles.itemAmount,
                            {
                              color:
                                row.type === "Revenue"
                                  ? palette.income
                                  : palette.expense,
                            },
                          ]}>
                          {row.type === "Revenue" ? "+" : "−"}
                          {formatMoney(row.amount, accountCurrency)}
                        </Text>
                      </View>
                      <Text style={styles.itemTitle}>{row.narration}</Text>
                      <Text style={styles.itemMeta}>
                        Statement line #{row.row_index + 1} · awaiting review or
                        commit
                      </Text>
                    </View>
                  ))}
                  <ActionButton
                    icon="file-check-outline"
                    label="Review & commit in Import"
                    onPress={() => router.push(ROUTES.IMPORTS as Href)}
                    tone="quiet"
                  />
                </View>
              )
            ) : null}

            {activeTab === "ledger_gaps" ? (
              summary.unmatchedLedgerTransactions.length === 0 ? (
                <StatePanel
                  description="Every ledger transaction inside the covered statement interval has a statement match."
                  title="No unmatched ledger entries in period"
                />
              ) : (
                <View style={styles.list}>
                  {summary.unmatchedLedgerTransactions.map((tx) => (
                    <View key={tx.id} style={styles.itemCard}>
                      <View style={styles.itemTop}>
                        <Text style={styles.itemDate}>
                          {tx.transaction_date} · {(tx.source ?? "manual").toUpperCase()}
                        </Text>
                        <Text
                          style={[
                            styles.itemAmount,
                            {
                              color:
                                tx.type === "Revenue"
                                  ? palette.income
                                  : palette.expense,
                            },
                          ]}>
                          {tx.type === "Revenue" ? "+" : "−"}
                          {formatMoney(tx.amount, accountCurrency)}
                        </Text>
                      </View>
                      <Text style={styles.itemTitle}>
                        {tx.note || "Manual ledger transaction"}
                      </Text>
                      <Text style={styles.itemMeta}>
                        In covered range [{summary.periodStart}..{summary.periodEnd}]
                        · not linked to a statement line
                      </Text>
                    </View>
                  ))}
                </View>
              )
            ) : null}

            {activeTab === "matched" ? (
              summary.matchedStatementRows.length === 0 ? (
                <StatePanel
                  description="No matched or imported statement rows in this scope yet."
                  title="No matched rows"
                />
              ) : (
                <View style={styles.list}>
                  {summary.matchedStatementRows.map((row) => (
                    <View key={row.id} style={styles.itemCard}>
                      <View style={styles.itemTop}>
                        <Text style={styles.itemDate}>
                          {row.transaction_date} · RECONCILED
                        </Text>
                        <Text
                          style={[
                            styles.itemAmount,
                            {
                              color:
                                row.type === "Revenue"
                                  ? palette.income
                                  : palette.expense,
                            },
                          ]}>
                          {row.type === "Revenue" ? "+" : "−"}
                          {formatMoney(row.amount, accountCurrency)}
                        </Text>
                      </View>
                      <Text style={styles.itemTitle}>{row.narration}</Text>
                      <Text style={styles.itemMeta}>
                        Linked tx:{" "}
                        {row.committed_transaction_id ??
                          row.matched_transaction_id ??
                          "matched"}
                      </Text>
                    </View>
                  ))}
                </View>
              )
            ) : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    content: {
      alignSelf: "center",
      gap: 18,
      maxWidth: 720,
      paddingHorizontal: 20,
      paddingTop: 14,
      width: "100%",
    },
    topBar: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    backButton: {
      alignItems: "center",
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 12,
    },
    backLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.8,
    },
    sectionBlock: { gap: 8 },
    sectionLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.8,
    },
    chipRow: { gap: 8 },
    chip: {
      alignItems: "center",
      borderColor: palette.line,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      minHeight: 40,
      paddingHorizontal: 13,
      paddingVertical: 6,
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
    chipTextSelected: { color: palette.onAction },
    periodCard: {
      backgroundColor: palette.surface,
      borderColor: palette.line,
      borderRadius: 16,
      borderWidth: 1,
      gap: 12,
      padding: 14,
    },
    periodInputs: { flexDirection: "row", gap: 10 },
    periodFieldWrap: { flex: 1, minWidth: 0 },
    scopeHint: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    transferNotice: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.signalCyan, 0.08),
      borderColor: withAlpha(palette.signalCyan, 0.35),
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    transferNoticeText: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    list: { gap: 10 },
    itemCard: {
      backgroundColor: palette.surface,
      borderColor: palette.line,
      borderRadius: 14,
      borderWidth: 1,
      gap: 5,
      padding: 14,
    },
    itemTop: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    itemDate: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.6,
    },
    itemAmount: {
      fontFamily: fonts.ledger,
      fontSize: fs(13),
      fontVariant: ["tabular-nums"],
    },
    itemTitle: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
    },
    itemMeta: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
  });
