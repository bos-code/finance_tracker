import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { File as ExpoFile } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { router, type Href } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { PageHeading } from "@/components/finance/page-heading";
import { SegmentedControl } from "@/components/finance/segmented-control";
import { StatePanel } from "@/components/finance/state-panel";
import { Pressable } from "@/components/ui/pressable";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import type {
  BankStatementTemplateContract,
  CategoryRuleMatchType,
  StatementBalanceCheckStatus,
  StatementColumnMapping,
  StatementFileFormat,
  StatementImportContract,
  StatementImportRowContract,
  TransactionType,
} from "@/contracts/backend";
import {
  buildLearnedCategoryMappings,
  detectTransferHints,
  editStatementRowDetails,
  generateStatementCommitIdempotencyKey,
  getRowBlockingFlags,
  parseAndReconcileStatement,
  parseStatementAmount,
  validateStatementImportForCommit,
  type TransferCandidateEntry,
} from "@/features/imports";
import {
  useApproveValidatedNewRows,
  useBankStatementTemplates,
  useCategoryRules,
  useCommitStatementImport,
  useCreateCategoryRule,
  useDeleteCategoryRule,
  useExistingTransactionsForImport,
  useReapplyCategoryRules,
  useSaveBankStatementTemplate,
  useStageStatementImport,
  useStatementImportRows,
  useStatementImports,
  useUndoStatementImport,
  useUpdateStatementImportRow,
} from "@/hooks/use-statement-imports";
import { useWorkspace } from "@/hooks/use-workspace";
import { ROUTES } from "@/navigation/route-names";
import { backendErrorMessage } from "@/services/backend/errors";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import type { AppPalette } from "@/theme/themes";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";
import { parseAmountInput } from "@/utils/validators";

type RowFilter = "all" | "needs_review" | "new" | "matched" | "skipped";

const ROW_FILTER_OPTIONS: { label: string; value: RowFilter }[] = [
  { label: "All", value: "all" },
  { label: "Review", value: "needs_review" },
  { label: "New", value: "new" },
  { label: "Matched", value: "matched" },
  { label: "Skipped", value: "skipped" },
];

type PendingPickedFile = {
  bytes: Uint8Array;
  fileName: string;
  format: StatementFileFormat;
  headers: string[];
  mimeType: string | null;
  openingBalanceMinor?: number;
  requiresDateOrderConfirmation: boolean;
  sheetName?: string;
  sheetNames?: string[];
};

function balanceBadgeTone(
  status: StatementBalanceCheckStatus,
  palette: AppPalette,
) {
  if (status === "verified") return palette.income;
  if (status === "failed") return palette.expense;
  return palette.warning;
}

function balanceBadgeLabel(status: StatementBalanceCheckStatus) {
  if (status === "verified") return "BALANCE CHECKED";
  if (status === "failed") return "BALANCE MISMATCH";
  return "BALANCE INCOMPLETE";
}

function rowMatchLabel(row: StatementImportRowContract) {
  if (row.review_decision === "skipped") return "SKIPPED";
  if (row.match_status === "matched") return "MATCHED";
  if (row.match_status === "probable_match") {
    return row.review_decision === "approved" ? "LINKED" : "PROBABLE";
  }
  if (row.match_status === "conflict") {
    return row.review_decision === "approved" ? "RESOLVED" : "CONFLICT";
  }
  return row.review_decision === "approved" ? "READY NEW" : "NEW";
}

function rowMatchColor(
  row: StatementImportRowContract,
  palette: AppPalette,
) {
  if (row.review_decision === "skipped") return palette.textQuiet;
  if (getRowBlockingFlags(row).length > 0) return palette.expense;
  if (row.match_status === "conflict") return palette.expense;
  if (row.match_status === "probable_match") {
    return row.review_decision === "approved" ? palette.income : palette.warning;
  }
  if (row.match_status === "matched") return palette.income;
  return row.review_decision === "approved" ? palette.action : palette.textMuted;
}

async function readPickedAssetBytes(
  asset: DocumentPicker.DocumentPickerAsset,
): Promise<Uint8Array> {
  if (asset.file) {
    return new Uint8Array(await asset.file.arrayBuffer());
  }
  return new Uint8Array(await new ExpoFile(asset.uri).arrayBuffer());
}

export function StatementImportScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { accounts, activeAccount, categoriesById, categoriesForType, workspace } =
    useWorkspace();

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
  const templatesQuery = useBankStatementTemplates();
  const rulesQuery = useCategoryRules();
  const existingTxQuery = useExistingTransactionsForImport(accountId || undefined);
  const workspaceTxQuery = useExistingTransactionsForImport(undefined);

  const [selectedImportId, setSelectedImportId] = useState<string | null>(null);
  const imports = useMemo(() => importsQuery.data ?? [], [importsQuery.data]);
  const activeImport: StatementImportContract | null = useMemo(
    () =>
      imports.find((imp) => imp.id === selectedImportId) ?? imports[0] ?? null,
    [imports, selectedImportId],
  );

  const rowsQuery = useStatementImportRows(activeImport?.id ?? null);
  const rows = useMemo(() => rowsQuery.data ?? [], [rowsQuery.data]);

  const stageMutation = useStageStatementImport();
  const updateRowMutation = useUpdateStatementImportRow();
  const approveNewMutation = useApproveValidatedNewRows();
  const commitMutation = useCommitStatementImport();
  const undoMutation = useUndoStatementImport();
  const createRuleMutation = useCreateCategoryRule();
  const deleteRuleMutation = useDeleteCategoryRule();
  const reapplyRulesMutation = useReapplyCategoryRules();
  const saveTemplateMutation = useSaveBankStatementTemplate();

  const [rowFilter, setRowFilter] = useState<RowFilter>("all");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    null,
  );
  const [openingBalanceText, setOpeningBalanceText] = useState("");
  const [pendingFile, setPendingFile] = useState<PendingPickedFile | null>(null);
  const [dateOrder, setDateOrder] = useState<"DMY" | "MDY">("DMY");
  const [mappingSheetOpen, setMappingSheetOpen] = useState(false);
  const [mappingDraft, setMappingDraft] = useState<StatementColumnMapping>({});
  const [selectedSheetName, setSelectedSheetName] = useState("");
  const [templateBankName, setTemplateBankName] = useState("");
  const [templateName, setTemplateName] = useState("");

  const [editingRow, setEditingRow] = useState<StatementImportRowContract | null>(
    null,
  );
  const [editNarration, setEditNarration] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("uncategorized");
  const [editLinkTxId, setEditLinkTxId] = useState<string | null>(null);

  const [rulesSheetOpen, setRulesSheetOpen] = useState(false);
  const [rulePattern, setRulePattern] = useState("");
  const [ruleCategoryId, setRuleCategoryId] = useState("eat");
  const [ruleMatchType, setRuleMatchType] =
    useState<CategoryRuleMatchType>("contains");
  const [ruleType, setRuleType] = useState<"all" | TransactionType>("all");

  const [transferSheetOpen, setTransferSheetOpen] = useState(false);
  const [commitKeyMap, setCommitKeyMap] = useState<Record<string, string>>({});
  const [exchangeRateText, setExchangeRateText] = useState("1");

  const activeTemplate: BankStatementTemplateContract | null = useMemo(
    () =>
      (templatesQuery.data ?? []).find((t) => t.id === selectedTemplateId) ??
      null,
    [selectedTemplateId, templatesQuery.data],
  );

  const readiness = useMemo(
    () =>
      validateStatementImportForCommit(rows, {
        balanceCheckStatus: activeImport?.balance_check_status,
      }),
    [activeImport?.balance_check_status, rows],
  );

  const needsReviewCount = useMemo(
    () =>
      rows.filter(
        (r) =>
          r.review_decision !== "skipped" &&
          (r.match_status === "conflict" ||
            (r.match_status === "probable_match" &&
              r.review_decision === "pending") ||
            getRowBlockingFlags(r).length > 0 ||
            (activeImport?.balance_check_status === "failed" &&
              !r.balance_verified)),
      ).length,
    [activeImport?.balance_check_status, rows],
  );

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (rowFilter === "skipped") return row.review_decision === "skipped";
      if (rowFilter === "matched") {
        return (
          row.review_decision !== "skipped" &&
          (row.match_status === "matched" ||
            (row.match_status === "probable_match" &&
              row.review_decision === "approved"))
        );
      }
      if (rowFilter === "new") {
        return row.review_decision !== "skipped" && row.match_status === "new";
      }
      if (rowFilter === "needs_review") {
        return (
          row.review_decision !== "skipped" &&
          (row.match_status === "conflict" ||
            (row.match_status === "probable_match" &&
              row.review_decision === "pending") ||
            getRowBlockingFlags(row).length > 0 ||
            (activeImport?.balance_check_status === "failed" &&
              !row.balance_verified))
        );
      }
      return true;
    });
  }, [activeImport?.balance_check_status, rowFilter, rows]);

  const transferHints = useMemo(() => {
    const candidates: TransferCandidateEntry[] = [];
    const seenIds = new Set<string>();

    for (const tx of workspaceTxQuery.data ?? []) {
      seenIds.add(tx.id);
      candidates.push({
        accountId: tx.account_id,
        amount: tx.amount,
        currencyCode: tx.currency_code,
        id: tx.id,
        narration: tx.note,
        source: tx.source,
        transactionDate: tx.transaction_date,
        type: tx.type,
      });
    }

    for (const row of rows) {
      if (row.review_decision === "skipped") continue;
      if (row.committed_transaction_id && seenIds.has(row.committed_transaction_id)) {
        continue;
      }
      if (row.matched_transaction_id && seenIds.has(row.matched_transaction_id)) {
        continue;
      }
      candidates.push({
        accountId: row.account_id,
        amount: row.amount,
        amountMinor: row.amount_minor,
        currencyCode: row.currency_code,
        id: `stmt-row:${row.id}`,
        narration: row.narration,
        source: "statement_import",
        transactionDate: row.transaction_date,
        type: row.type,
      });
    }

    return detectTransferHints(candidates);
  }, [rows, workspaceTxQuery.data]);

  const existingTxById = useMemo(
    () =>
      new Map((existingTxQuery.data ?? []).map((tx) => [tx.id, tx])),
    [existingTxQuery.data],
  );
  const accountNamesById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  const stageFromBytes = useCallback(
    async (params: {
      bytes: Uint8Array;
      datePref?: "DMY" | "MDY";
      fileName: string;
      mimeType: string | null;
      openingBalanceMinor?: number;
      templateOverride?: BankStatementTemplateContract | null;
    }) => {
      if (!effectiveAccount) {
        Alert.alert("No account selected", "Select a target account first.");
        return;
      }
      const existingTransactions = existingTxQuery.data ?? [];
      const result = await stageMutation.mutateAsync({
        accountId: effectiveAccount.id,
        bytes: params.bytes,
        currencyCode: effectiveAccount.currency_code,
        dateOrder: params.datePref ?? dateOrder,
        existingTransactions,
        fileName: params.fileName,
        mimeType: params.mimeType,
        openingBalanceMinor: params.openingBalanceMinor,
        retainSourceFile: false,
        template: params.templateOverride ?? activeTemplate,
      });

      if (!result.pipeline.ok) {
        Alert.alert(
          result.pipeline.status === "unsupported"
            ? "Unsupported statement file"
            : "Could not parse statement",
          result.pipeline.message,
        );
        return;
      }

      if (result.statementImport) {
        setSelectedImportId(result.statementImport.id);
      }
      setPendingFile(null);
      setOpeningBalanceText("");
      setMappingSheetOpen(false);
    },
    [activeTemplate, dateOrder, effectiveAccount, existingTxQuery.data, stageMutation],
  );

  const handlePickDocument = async () => {
    if (!effectiveAccount) {
      Alert.alert("Account required", "Create or choose an account first.");
      return;
    }

    const openingText = openingBalanceText.trim();
    let openingBalanceMinor: number | undefined;
    if (openingText) {
      const opening = parseStatementAmount(openingText);
      const validFormat = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(openingText);
      if (!validFormat || !opening.ok) {
        Alert.alert("Invalid opening balance", "Enter an amount like 1000.50 or -1000.50, or leave it blank.");
        return;
      }
      openingBalanceMinor = opening.isNegative ? -opening.minorUnits : opening.minorUnits;
    }
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        base64: false,
        copyToCacheDirectory: true,
        multiple: false,
        type: [
          "text/csv",
          "text/comma-separated-values",
          "text/plain",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/pdf",
        ],
      });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const bytes = await readPickedAssetBytes(asset);
      const existingTransactions = existingTxQuery.data ?? [];

      const preview = await parseAndReconcileStatement({
        accountId: effectiveAccount.id,
        bytes,
        currencyCode: effectiveAccount.currency_code,
        existingTransactions,
        fileName: asset.name,
        learnedMappings: buildLearnedCategoryMappings(existingTransactions),
        mimeType: asset.mimeType ?? null,
        openingBalanceMinor,
        template: activeTemplate
          ? {
              columnMapping: activeTemplate.column_mapping,
              dateFormat: activeTemplate.date_format,
              delimiter: activeTemplate.delimiter,
              headerRowIndex: activeTemplate.header_row_index,
              sheetName: activeTemplate.sheet_name,
            }
          : undefined,
        userRules: rulesQuery.data ?? [],
      });

      if (!preview.ok) {
        if (preview.format && preview.status === "failed") {
          setPendingFile({
            bytes,
            fileName: asset.name,
            format: preview.format,
            headers: [],
            mimeType: asset.mimeType ?? null,
            openingBalanceMinor,
            requiresDateOrderConfirmation: false,
          });
          setMappingDraft(activeTemplate?.column_mapping ?? {});
          setMappingSheetOpen(true);
          Alert.alert("Column mapping needed", preview.message);
          return;
        }
        Alert.alert(
          preview.status === "unsupported"
            ? "Unsupported statement"
            : "Statement error",
          preview.message,
        );
        return;
      }

      if (
        preview.requiresDateOrderConfirmation ||
        (preview.sheetNames && preview.sheetNames.length > 1 && !activeTemplate)
      ) {
        setPendingFile({
          bytes,
          fileName: asset.name,
          format: preview.format,
          headers: preview.headers,
          mimeType: asset.mimeType ?? null,
          openingBalanceMinor,
          requiresDateOrderConfirmation: preview.requiresDateOrderConfirmation,
          sheetName: preview.sheetName,
          sheetNames: preview.sheetNames,
        });
        setSelectedSheetName(preview.sheetName ?? preview.sheetNames?.[0] ?? "");
        setMappingDraft(activeTemplate?.column_mapping ?? {});
        setMappingSheetOpen(true);
        return;
      }

      await stageFromBytes({
        bytes,
        fileName: asset.name,
        mimeType: asset.mimeType ?? null,
        openingBalanceMinor,
      });
    } catch (error) {
      Alert.alert("Statement upload failed", backendErrorMessage(error));
    }
  };

  const handleConfirmMappingAndStage = async () => {
    if (!pendingFile || !effectiveAccount) return;
    try {
      const hasMapping = Object.values(mappingDraft).some(
        (v) => v !== undefined && String(v).trim() !== "",
      );

      let savedTemplate: BankStatementTemplateContract | null = activeTemplate;
      if (templateBankName.trim() && templateName.trim()) {
        savedTemplate = await saveTemplateMutation.mutateAsync({
          accountId: effectiveAccount.id,
          bankName: templateBankName.trim(),
          columnMapping: mappingDraft,
          dateFormat: dateOrder,
          fileFormat: pendingFile.format,
          sheetName: selectedSheetName || null,
          templateName: templateName.trim(),
        });
        setSelectedTemplateId(savedTemplate.id);
      }

      const inlineTemplate: BankStatementTemplateContract | null =
        savedTemplate ??
        (hasMapping || selectedSheetName
          ? {
              account_id: effectiveAccount.id,
              bank_name: "Custom",
              column_mapping: mappingDraft,
              created_at: new Date().toISOString(),
              date_format: dateOrder,
              delimiter: null,
              file_format: pendingFile.format,
              header_row_index: null,
              id: "inline",
              sheet_name: selectedSheetName || null,
              template_name: "Custom",
              updated_at: new Date().toISOString(),
              user_id: "",
              workspace_id: workspace?.id ?? "",
            }
          : null);

      await stageFromBytes({
        bytes: pendingFile.bytes,
        datePref: dateOrder,
        fileName: pendingFile.fileName,
        mimeType: pendingFile.mimeType,
        openingBalanceMinor: pendingFile.openingBalanceMinor,
        templateOverride: inlineTemplate,
      });
    } catch (error) {
      Alert.alert("Could not apply column mapping", backendErrorMessage(error));
    }
  };

  const openRowEditor = (row: StatementImportRowContract) => {
    setEditingRow(row);
    setEditNarration(row.narration);
    setEditCategoryId(row.category_id);
    setEditLinkTxId(row.matched_transaction_id);
  };

  const handleSaveRowEdits = async () => {
    if (!editingRow) return;
    try {
      const edited = editStatementRowDetails(editingRow, {
        categoryId: editCategoryId,
        clearErrorFlags: true,
        narration: editNarration,
      });
      await updateRowMutation.mutateAsync({
        rowId: editingRow.id,
        updates: {
          category_id: edited.category_id,
          category_source: edited.category_source,
          matched_transaction_id: editLinkTxId,
          narration: edited.narration,
          validation_flags: edited.validation_flags,
        },
      });
      setEditingRow(null);
      void Haptics.selectionAsync();
    } catch (error) {
      Alert.alert("Invalid row details", backendErrorMessage(error));
    }
  };

  const handleQuickApproveNew = async (row: StatementImportRowContract) => {
    try {
      await updateRowMutation.mutateAsync({
        rowId: row.id,
        updates: {
          match_confidence: 0,
          match_status: "new",
          matched_transaction_id: null,
          review_decision: "approved",
        },
      });
      void Haptics.selectionAsync();
    } catch (error) {
      Alert.alert("Could not approve row", backendErrorMessage(error));
    }
  };

  const handleQuickLink = async (
    row: StatementImportRowContract,
    txId: string,
  ) => {
    try {
      await updateRowMutation.mutateAsync({
        rowId: row.id,
        updates: {
          matched_transaction_id: txId,
          review_decision: "approved",
        },
      });
      void Haptics.selectionAsync();
    } catch (error) {
      Alert.alert("Could not link row", backendErrorMessage(error));
    }
  };

  const handleQuickSkip = async (row: StatementImportRowContract) => {
    try {
      await updateRowMutation.mutateAsync({
        rowId: row.id,
        updates: {
          review_decision:
            row.review_decision === "skipped" ? "pending" : "skipped",
        },
      });
      void Haptics.selectionAsync();
    } catch (error) {
      Alert.alert("Could not update row", backendErrorMessage(error));
    }
  };

  const handleAcceptValidatedNew = async () => {
    if (!activeImport) return;
    try {
      await approveNewMutation.mutateAsync({
        importRecord: activeImport,
        rows,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      Alert.alert("Could not approve new rows", backendErrorMessage(error));
    }
  };

  const needsExchangeRate = Boolean(
    activeImport &&
      workspace &&
      activeImport.currency_code.toUpperCase() !==
        workspace.default_currency.toUpperCase(),
  );

  const handleCommitImport = async () => {
    if (!activeImport) return;
    if (!readiness.canCommit) {
      Alert.alert(
        "Review required before commit",
        readiness.blockers[0]?.message ??
          "Resolve all ambiguous, conflict, or failed rows first.",
      );
      return;
    }

    let rate = 1;
    if (needsExchangeRate) {
      const parsedRate = parseAmountInput(exchangeRateText);
      if (!parsedRate.ok) {
        Alert.alert("Exchange rate required", parsedRate.message);
        return;
      }
      rate = parsedRate.value;
    }

    const existingKey = commitKeyMap[activeImport.id];
    const idempotencyKey =
      existingKey ?? generateStatementCommitIdempotencyKey(activeImport.id);
    if (!existingKey) {
      setCommitKeyMap((prev) => ({ ...prev, [activeImport.id]: idempotencyKey }));
    }

    try {
      const result = await commitMutation.mutateAsync({
        exchangeRate: rate,
        idempotencyKey,
        importRecord: activeImport,
        rows,
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        "Statement committed",
        `Created ${result.createdCount} new entries, linked ${result.linkedCount} existing entries, and skipped ${result.skippedCount}.`,
      );
    } catch (error) {
      Alert.alert("Commit failed", backendErrorMessage(error));
    }
  };

  const handleUndoImport = () => {
    if (!activeImport) return;
    Alert.alert(
      "Undo entire statement import?",
      "This removes every ledger transaction created by this import while keeping any pre-existing manual entries you linked.",
      [
        { text: "Cancel", style: "cancel" },
        {
          style: "destructive",
          text: "Undo import",
          onPress: async () => {
            try {
              const result = await undoMutation.mutateAsync(activeImport);
              void Haptics.notificationAsync(
                Haptics.NotificationFeedbackType.Success,
              );
              Alert.alert(
                "Statement import undone",
                `Removed ${result.deletedCount} imported transactions and preserved ${result.preservedLinkedCount} manually linked transactions.`,
              );
            } catch (error) {
              Alert.alert("Undo failed", backendErrorMessage(error));
            }
          },
        },
      ],
    );
  };

  const handleAddRuleAndReapply = async () => {
    if (!rulePattern.trim()) {
      Alert.alert("Pattern required", "Enter merchant text to match.");
      return;
    }
    try {
      await createRuleMutation.mutateAsync({
        categoryId: ruleCategoryId,
        matchType: ruleMatchType,
        pattern: rulePattern.trim(),
        transactionType: ruleType === "all" ? null : ruleType,
      });
      setRulePattern("");
      if (rows.length > 0) {
        await reapplyRulesMutation.mutateAsync({
          existingTransactions: existingTxQuery.data ?? [],
          rows,
        });
      }
      void Haptics.selectionAsync();
    } catch (error) {
      Alert.alert("Could not save rule", backendErrorMessage(error));
    }
  };

  const editCategories = useMemo(
    () => categoriesForType(editingRow?.type ?? "Expenditure"),
    [categoriesForType, editingRow?.type],
  );
  const ruleCategories = useMemo(
    () => categoriesForType(ruleType === "Revenue" ? "Revenue" : "Expenditure"),
    [categoriesForType, ruleType],
  );

  const linkCandidates = useMemo(() => {
    if (!editingRow) return [];
    return (existingTxQuery.data ?? [])
      .filter((tx) => tx.type === editingRow.type)
      .slice(0, 12);
  }, [editingRow, existingTxQuery.data]);

  const isCommitted = activeImport?.status === "committed";
  const isUndone = activeImport?.status === "undone";
  const isEditable = Boolean(activeImport && !isCommitted && !isUndone);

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
              void rowsQuery.refetch();
            }}
            refreshing={importsQuery.isRefetching || rowsQuery.isRefetching}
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
            accessibilityLabel="Open reconciliation view"
            accessibilityRole="button"
            onPress={() => router.push(ROUTES.RECONCILIATION as Href)}
            style={({ pressed }) => [
              styles.backButton,
              { opacity: pressed ? 0.58 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.action}
              name="scale-balance"
              size={16}
            />
            <Text style={[styles.backLabel, { color: palette.action }]}>
              RECONCILE
            </Text>
          </Pressable>
        </View>

        <PageHeading
          description="Import CSV, XLSX, or text PDF bank statements deterministically, verify running balances, resolve matches, and commit atomically."
          eyebrow="LEDGER / STATEMENT IMPORT"
          title="Import statement"
        />

        <View style={styles.sectionBlock}>
          <Text style={styles.sectionLabel}>TARGET ACCOUNT</Text>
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
                    setSelectedImportId(null);
                    setOpeningBalanceText("");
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

        {(templatesQuery.data ?? []).length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>SAVED BANK TEMPLATE</Text>
            <ScrollView
              contentContainerStyle={styles.chipRow}
              horizontal
              showsHorizontalScrollIndicator={false}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedTemplateId === null }}
                onPress={() => setSelectedTemplateId(null)}
                style={({ pressed }) => [
                  styles.chip,
                  selectedTemplateId === null ? styles.chipSelected : null,
                  { opacity: pressed ? 0.62 : 1 },
                ]}>
                <Text
                  style={[
                    styles.chipText,
                    selectedTemplateId === null ? styles.chipTextSelected : null,
                  ]}>
                  Auto-detect headers
                </Text>
              </Pressable>
              {(templatesQuery.data ?? []).map((tpl) => {
                const selected = tpl.id === selectedTemplateId;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={tpl.id}
                    onPress={() => setSelectedTemplateId(tpl.id)}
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
                      {tpl.bank_name} · {tpl.template_name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.actionStack}>
          <FinanceField
            label="Statement opening balance (optional)"
            onChangeText={setOpeningBalanceText}
            placeholder="Balance before the first transaction"
            value={openingBalanceText}
          />
          <ActionButton
            disabled={!effectiveAccount}
            icon="file-upload-outline"
            label="Pick statement (CSV, XLSX, PDF)"
            loading={stageMutation.isPending}
            onPress={() => void handlePickDocument()}
          />
          <ActionButton
            icon="tune-variant"
            label={`Category rules (${(rulesQuery.data ?? []).length})`}
            onPress={() => setRulesSheetOpen(true)}
            tone="quiet"
          />
        </View>

        {imports.length > 0 ? (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>STAGED & COMMITTED IMPORTS</Text>
            <ScrollView
              contentContainerStyle={styles.chipRow}
              horizontal
              showsHorizontalScrollIndicator={false}>
              {imports.map((imp) => {
                const selected = imp.id === activeImport?.id;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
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
                      {imp.file_name} ({imp.status.replaceAll("_", " ")})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}

        {transferHints.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setTransferSheetOpen(true)}
            style={({ pressed }) => [
              styles.transferBanner,
              { opacity: pressed ? 0.72 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.signalCyan}
              name="swap-horizontal-circle-outline"
              size={18}
            />
            <View style={styles.transferCopy}>
              <Text style={styles.transferTitle}>
                {transferHints.length} potential internal transfer
                {transferHints.length === 1 ? "" : "s"} detected
              </Text>
              <Text style={styles.transferSub}>
                Review only — spend and income totals remain untouched. Tap to
                inspect.
              </Text>
            </View>
            <MaterialCommunityIcons
              color={palette.textQuiet}
              name="chevron-right"
              size={18}
            />
          </Pressable>
        ) : null}

        {importsQuery.isLoading ? (
          <StatePanel
            description="Loading staged statement imports for this account."
            loading
            title="Loading imports"
          />
        ) : !activeImport ? (
          <StatePanel
            description="Pick a CSV, XLSX, or text-based PDF bank statement above. Scanned/image PDFs and encrypted files are safely rejected before any write."
            title="No statement selected"
          />
        ) : (
          <View style={styles.importCard}>
            <View style={styles.importHeader}>
              <View style={styles.importMeta}>
                <Text numberOfLines={1} style={styles.importTitle}>
                  {activeImport.file_name}
                </Text>
                <Text style={styles.importSubtitle}>
                  STATUS: {activeImport.status.replaceAll("_", " ").toUpperCase()} ·{" "}
                  {activeImport.currency_code}
                </Text>
              </View>
              <View
                style={[
                  styles.balanceBadge,
                  {
                    borderColor: withAlpha(
                      balanceBadgeTone(activeImport.balance_check_status, palette),
                      0.45,
                    ),
                    backgroundColor: withAlpha(
                      balanceBadgeTone(activeImport.balance_check_status, palette),
                      0.1,
                    ),
                  },
                ]}>
                <Text
                  style={[
                    styles.balanceBadgeText,
                    {
                      color: balanceBadgeTone(
                        activeImport.balance_check_status,
                        palette,
                      ),
                    },
                  ]}>
                  {balanceBadgeLabel(activeImport.balance_check_status)}
                </Text>
              </View>
            </View>

            {activeImport.balance_check_status === "verified" ? (
              <Text style={styles.importSubtitle}>
                Running balances are checked on parsed rows. An opening
                balance is checked only when supplied. A ledger check is separate.
              </Text>
            ) : null}

            <View style={styles.countsGrid}>
              <View style={styles.countBox}>
                <Text style={styles.countValue}>{activeImport.total_rows}</Text>
                <Text style={styles.countLabel}>FOUND</Text>
              </View>
              <View style={styles.countBox}>
                <Text style={[styles.countValue, { color: palette.income }]}>
                  {activeImport.matched_count}
                </Text>
                <Text style={styles.countLabel}>MATCHED</Text>
              </View>
              <View style={styles.countBox}>
                <Text style={[styles.countValue, { color: palette.action }]}>
                  {activeImport.new_count}
                </Text>
                <Text style={styles.countLabel}>NEW</Text>
              </View>
              <View style={styles.countBox}>
                <Text style={[styles.countValue, { color: palette.warning }]}>
                  {activeImport.probable_count}
                </Text>
                <Text style={styles.countLabel}>PROBABLE</Text>
              </View>
              <View style={styles.countBox}>
                <Text style={[styles.countValue, { color: palette.expense }]}>
                  {needsReviewCount}
                </Text>
                <Text style={styles.countLabel}>REVIEW</Text>
              </View>
            </View>

            {activeImport.balance_check_status === "failed" ? (
              <View accessibilityRole="alert" style={styles.warningBox}>
                <MaterialCommunityIcons
                  color={palette.expense}
                  name="alert-octagon-outline"
                  size={16}
                />
                <Text style={styles.warningText}>
                  Running balance check failed on one or more rows. Bulk accept
                  is blocked — skip unverified rows before committing.
                </Text>
              </View>
            ) : null}

            {needsExchangeRate && isEditable ? (
              <FinanceField
                keyboardType="decimal-pad"
                label={`Exchange rate (${activeImport.currency_code} to ${workspace?.default_currency})`}
                onChangeText={setExchangeRateText}
                placeholder="1.0"
                value={exchangeRateText}
              />
            ) : null}

            {isEditable ? (
              <View style={styles.actionStack}>
                <ActionButton
                  disabled={rows.length === 0}
                  icon="check-all"
                  label="Accept validated new rows"
                  loading={approveNewMutation.isPending}
                  onPress={() => void handleAcceptValidatedNew()}
                  tone="quiet"
                />
                <ActionButton
                  disabled={!readiness.canCommit}
                  icon="database-check-outline"
                  label={
                    readiness.canCommit
                      ? `Commit ${readiness.approvedNewCount} new + ${readiness.linkedCount} linked`
                      : `Resolve ${readiness.blockers.length} review blocker${readiness.blockers.length === 1 ? "" : "s"}`
                  }
                  loading={commitMutation.isPending}
                  onPress={() => void handleCommitImport()}
                />
                {!readiness.canCommit && readiness.blockers[0] ? (
                  <Text style={styles.blockerHint}>
                    {readiness.blockers[0].message}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {isCommitted ? (
              <ActionButton
                icon="undo-variant"
                label="Undo entire statement import"
                loading={undoMutation.isPending}
                onPress={handleUndoImport}
                tone="danger"
              />
            ) : null}

            <SegmentedControl
              accessibilityLabel="Filter statement rows"
              onChange={setRowFilter}
              options={ROW_FILTER_OPTIONS}
              value={rowFilter}
            />

            {rowsQuery.isLoading ? (
              <StatePanel
                description="Reading staged rows for this statement."
                loading
                title="Loading rows"
              />
            ) : filteredRows.length === 0 ? (
              <StatePanel
                description="Switch filters above to inspect other rows in this import."
                title="No rows in this filter"
              />
            ) : (
              <View style={styles.rowsList}>
                {filteredRows.map((row) => {
                  const tone = rowMatchColor(row, palette);
                  const flags = getRowBlockingFlags(row);
                  const categoryLabel =
                    categoriesById[row.category_id]?.label ?? row.category_id;
                  const matchedTx = row.matched_transaction_id
                    ? existingTxById.get(row.matched_transaction_id)
                    : null;

                  return (
                    <View key={row.id} style={styles.rowCard}>
                      <View style={styles.rowTopline}>
                        <Text style={styles.rowDate}>
                          #{row.row_index + 1} · {row.transaction_date}
                        </Text>
                        <View
                          style={[
                            styles.rowPill,
                            {
                              borderColor: withAlpha(tone, 0.45),
                              backgroundColor: withAlpha(tone, 0.1),
                            },
                          ]}>
                          <Text style={[styles.rowPillText, { color: tone }]}>
                            {rowMatchLabel(row)}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.rowBody}>
                        <View style={styles.rowCopy}>
                          <Text numberOfLines={2} style={styles.rowNarration}>
                            {row.narration}
                          </Text>
                          <Text style={styles.rowCategory}>
                            {categoryLabel} · {row.category_source.replaceAll("_", " ")}
                          </Text>
                          {matchedTx ? (
                            <Text style={styles.rowMatchedHint}>
                              Linked candidate: {matchedTx.note || "Manual entry"} (
                              {matchedTx.transaction_date})
                            </Text>
                          ) : null}
                          {flags.length > 0 ? (
                            <Text style={styles.rowFlagText}>
                              Flags: {flags.join(", ")}
                            </Text>
                          ) : null}
                        </View>
                        <Text
                          style={[
                            styles.rowAmount,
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

                      {isEditable ? (
                        <View style={styles.rowActions}>
                          {row.match_status === "probable_match" &&
                          row.matched_transaction_id &&
                          row.review_decision !== "approved" ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() =>
                                void handleQuickLink(
                                  row,
                                  row.matched_transaction_id!,
                                )
                              }
                              style={({ pressed }) => [
                                styles.miniAction,
                                { opacity: pressed ? 0.6 : 1 },
                              ]}>
                              <Text style={styles.miniActionText}>Link existing</Text>
                            </Pressable>
                          ) : null}

                          {row.match_status !== "new" ||
                          row.review_decision !== "approved" ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => void handleQuickApproveNew(row)}
                              style={({ pressed }) => [
                                styles.miniAction,
                                { opacity: pressed ? 0.6 : 1 },
                              ]}>
                              <Text style={styles.miniActionText}>
                                {row.match_status === "new"
                                  ? "Approve"
                                  : "Import as new"}
                              </Text>
                            </Pressable>
                          ) : null}

                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void handleQuickSkip(row)}
                            style={({ pressed }) => [
                              styles.miniAction,
                              { opacity: pressed ? 0.6 : 1 },
                            ]}>
                            <Text style={styles.miniActionText}>
                              {row.review_decision === "skipped"
                                ? "Unskip"
                                : "Skip"}
                            </Text>
                          </Pressable>

                          <Pressable
                            accessibilityRole="button"
                            onPress={() => openRowEditor(row)}
                            style={({ pressed }) => [
                              styles.miniAction,
                              { opacity: pressed ? 0.6 : 1 },
                            ]}>
                            <Text style={styles.miniActionText}>Edit</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* Column Mapping & Date Order Sheet */}
      <FinanceSheet
        description="Confirm date order, workbook sheet, or header column mapping before staging this statement."
        onClose={() => setMappingSheetOpen(false)}
        title="Statement mapping"
        visible={mappingSheetOpen}>
        {pendingFile ? (
          <>
            <Text style={styles.sheetHint}>
              File: {pendingFile.fileName} ({pendingFile.format.toUpperCase()})
            </Text>
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>NUMERIC DATE ORDER</Text>
              <SegmentedControl
                accessibilityLabel="Date order preference"
                onChange={setDateOrder}
                options={[
                  { label: "DD/MM/YYYY (DMY)", value: "DMY" },
                  { label: "MM/DD/YYYY (MDY)", value: "MDY" },
                ]}
                value={dateOrder}
              />
            </View>

            {pendingFile.sheetNames && pendingFile.sheetNames.length > 1 ? (
              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>WORKBOOK SHEET</Text>
                <View style={styles.chipWrap}>
                  {pendingFile.sheetNames.map((name) => {
                    const selected = selectedSheetName === name;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        key={name}
                        onPress={() => setSelectedSheetName(name)}
                        style={({ pressed }) => [
                          styles.chip,
                          selected ? styles.chipSelected : null,
                          { opacity: pressed ? 0.6 : 1 },
                        ]}>
                        <Text
                          style={[
                            styles.chipText,
                            selected ? styles.chipTextSelected : null,
                          ]}>
                          {name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <FinanceField
              label="Date column header (optional override)"
              onChangeText={(v) =>
                setMappingDraft((prev) => ({ ...prev, date: v || undefined }))
              }
              placeholder={pendingFile.headers[0] ?? "Posting Date"}
              value={String(mappingDraft.date ?? "")}
            />
            <FinanceField
              label="Description / Narration header"
              onChangeText={(v) =>
                setMappingDraft((prev) => ({
                  ...prev,
                  description: v || undefined,
                }))
              }
              placeholder={pendingFile.headers[1] ?? "Narration"}
              value={String(mappingDraft.description ?? "")}
            />
            <FinanceField
              label="Debit column header"
              onChangeText={(v) =>
                setMappingDraft((prev) => ({ ...prev, debit: v || undefined }))
              }
              placeholder="Debit"
              value={String(mappingDraft.debit ?? "")}
            />
            <FinanceField
              label="Credit column header"
              onChangeText={(v) =>
                setMappingDraft((prev) => ({ ...prev, credit: v || undefined }))
              }
              placeholder="Credit"
              value={String(mappingDraft.credit ?? "")}
            />
            <FinanceField
              label="Balance column header"
              onChangeText={(v) =>
                setMappingDraft((prev) => ({
                  ...prev,
                  balance: v || undefined,
                }))
              }
              placeholder="Balance"
              value={String(mappingDraft.balance ?? "")}
            />
            <FinanceField
              label="Save as bank template (bank name, optional)"
              onChangeText={setTemplateBankName}
              placeholder="e.g. GTBank"
              value={templateBankName}
            />
            {templateBankName.trim() ? (
              <FinanceField
                label="Template name"
                onChangeText={setTemplateName}
                placeholder="e.g. Monthly Naira CSV"
                value={templateName}
              />
            ) : null}
            <ActionButton
              icon="check"
              label="Parse & stage statement"
              loading={stageMutation.isPending}
              onPress={() => void handleConfirmMappingAndStage()}
            />
          </>
        ) : null}
      </FinanceSheet>

      {/* Per-Row Review & Category Override Sheet */}
      <FinanceSheet
        description="Edit narration, override category, or link directly to a matching manual entry."
        onClose={() => setEditingRow(null)}
        title="Review statement row"
        visible={editingRow !== null}>
        {editingRow ? (
          <>
            <FinanceField
              label="Narration"
              onChangeText={setEditNarration}
              value={editNarration}
            />
            <View style={styles.sectionBlock}>
              <Text style={styles.sectionLabel}>CATEGORY</Text>
              <View style={styles.chipWrap}>
                {editCategories.map((cat) => {
                  const selected = editCategoryId === cat.id;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      key={cat.id}
                      onPress={() => setEditCategoryId(cat.id)}
                      style={({ pressed }) => [
                        styles.chip,
                        selected ? styles.chipSelected : null,
                        { opacity: pressed ? 0.62 : 1 },
                      ]}>
                      <MaterialCommunityIcons
                        color={selected ? palette.onAction : cat.color}
                        name={cat.icon as never}
                        size={14}
                      />
                      <Text
                        style={[
                          styles.chipText,
                          selected ? styles.chipTextSelected : null,
                        ]}>
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {linkCandidates.length > 0 ? (
              <View style={styles.sectionBlock}>
                <Text style={styles.sectionLabel}>
                  LINK TO EXISTING LEDGER ENTRY (OPTIONAL)
                </Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setEditLinkTxId(null)}
                    style={({ pressed }) => [
                      styles.chip,
                      editLinkTxId === null ? styles.chipSelected : null,
                      { opacity: pressed ? 0.62 : 1 },
                    ]}>
                    <Text
                      style={[
                        styles.chipText,
                        editLinkTxId === null ? styles.chipTextSelected : null,
                      ]}>
                      None (import as new)
                    </Text>
                  </Pressable>
                  {linkCandidates.map((tx) => {
                    const selected = editLinkTxId === tx.id;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        key={tx.id}
                        onPress={() => setEditLinkTxId(tx.id)}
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
                          {tx.transaction_date} · {tx.note || tx.category_id} (
                          {formatMoney(tx.amount, accountCurrency)})
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <ActionButton
              icon="content-save-outline"
              label="Save row review"
              loading={updateRowMutation.isPending}
              onPress={() => void handleSaveRowEdits()}
            />
          </>
        ) : null}
      </FinanceSheet>

      {/* Deterministic Category Rules Sheet */}
      <FinanceSheet
        description="User keyword rules always take priority over learned merchant history."
        onClose={() => setRulesSheetOpen(false)}
        title="Category rules"
        visible={rulesSheetOpen}>
        <FinanceField
          label="Merchant / narration pattern"
          onChangeText={setRulePattern}
          placeholder="e.g. ikeja electric"
          value={rulePattern}
        />
        <SegmentedControl
          accessibilityLabel="Rule match type"
          onChange={setRuleMatchType}
          options={[
            { label: "Contains", value: "contains" },
            { label: "Starts with", value: "starts_with" },
            { label: "Exact", value: "exact" },
          ]}
          value={ruleMatchType}
        />
        <SegmentedControl
          accessibilityLabel="Rule transaction direction"
          onChange={setRuleType}
          options={[
            { label: "Both", value: "all" },
            { label: "Expense", value: "Expenditure" },
            { label: "Income", value: "Revenue" },
          ]}
          value={ruleType}
        />
        <View style={styles.chipWrap}>
          {ruleCategories.map((cat) => {
            const selected = ruleCategoryId === cat.id;
            return (
              <Pressable
                accessibilityRole="button"
                key={cat.id}
                onPress={() => setRuleCategoryId(cat.id)}
                style={({ pressed }) => [
                  styles.chip,
                  selected ? styles.chipSelected : null,
                  { opacity: pressed ? 0.6 : 1 },
                ]}>
                <Text
                  style={[
                    styles.chipText,
                    selected ? styles.chipTextSelected : null,
                  ]}>
                  {cat.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <ActionButton
          icon="plus"
          label="Save rule & re-apply"
          loading={createRuleMutation.isPending || reapplyRulesMutation.isPending}
          onPress={() => void handleAddRuleAndReapply()}
        />

        <View style={styles.rulesList}>
          {(rulesQuery.data ?? []).map((rule) => (
            <View key={rule.id} style={styles.ruleItem}>
              <View style={styles.ruleCopy}>
                <Text style={styles.ruleTitle}>
                  “{rule.pattern}” →{" "}
                  {categoriesById[rule.category_id]?.label ?? rule.category_id}
                </Text>
                <Text style={styles.ruleMeta}>
                  {rule.match_type.toUpperCase()} ·{" "}
                  {rule.transaction_type ?? "ALL TYPES"}
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Delete rule"
                accessibilityRole="button"
                onPress={() => void deleteRuleMutation.mutateAsync(rule.id)}
                style={({ pressed }) => [
                  styles.miniAction,
                  { opacity: pressed ? 0.6 : 1 },
                ]}>
                <Text style={[styles.miniActionText, { color: palette.expense }]}>
                  Remove
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      </FinanceSheet>

      {/* Internal Transfer Hints Sheet (#56) */}
      <FinanceSheet
        description="Equal-amount opposite-direction movements across two owned accounts within ±2 days. Review only — totals are not altered."
        onClose={() => setTransferSheetOpen(false)}
        title="Internal transfer hints"
        visible={transferSheetOpen}>
        {transferHints.map((hint) => (
          <View key={hint.id} style={styles.hintCard}>
            <Text style={styles.hintAmount}>
              {formatMoney(
                hint.amount,
                displayCurrencyForCode(hint.currencyCode),
              )}
            </Text>
            <Text style={styles.hintMeta}>
              From {accountNamesById.get(hint.outflowEntry.accountId) ?? "Account"}{" "}
              ({hint.outflowEntry.transactionDate}) →{" "}
              {accountNamesById.get(hint.inflowEntry.accountId) ?? "Account"} (
              {hint.inflowEntry.transactionDate})
            </Text>
            <Text style={styles.hintReason}>{hint.reason}</Text>
          </View>
        ))}
      </FinanceSheet>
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
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      alignItems: "center",
      borderColor: palette.line,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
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
    actionStack: { gap: 10 },
    transferBanner: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.signalCyan, 0.08),
      borderColor: withAlpha(palette.signalCyan, 0.35),
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    transferCopy: { flex: 1, gap: 2, minWidth: 0 },
    transferTitle: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    transferSub: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 15),
    },
    importCard: {
      backgroundColor: palette.surface,
      borderColor: palette.lineStrong,
      borderRadius: 20,
      borderWidth: 1,
      gap: 16,
      padding: 16,
    },
    importHeader: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
    },
    importMeta: { flex: 1, gap: 4, minWidth: 0 },
    importTitle: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
      fontSize: fs(15),
    },
    importSubtitle: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.6,
    },
    balanceBadge: {
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    balanceBadgeText: {
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.7,
    },
    countsGrid: {
      flexDirection: "row",
      gap: 8,
    },
    countBox: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      flex: 1,
      gap: 2,
      paddingVertical: 10,
    },
    countValue: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(18),
    },
    countLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(7),
      letterSpacing: 0.6,
    },
    warningBox: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.expense, 0.08),
      borderColor: withAlpha(palette.expense, 0.35),
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    warningText: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    blockerHint: {
      color: palette.expense,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    rowsList: { gap: 10 },
    rowCard: {
      backgroundColor: palette.canvas,
      borderColor: palette.line,
      borderRadius: 14,
      borderWidth: 1,
      gap: 10,
      padding: 12,
    },
    rowTopline: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    rowDate: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.6,
    },
    rowPill: {
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    rowPillText: {
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.6,
    },
    rowBody: {
      alignItems: "flex-start",
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
    },
    rowCopy: { flex: 1, gap: 3, minWidth: 0 },
    rowNarration: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
    },
    rowCategory: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
    rowMatchedHint: {
      color: palette.income,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
    rowFlagText: {
      color: palette.expense,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
    rowAmount: {
      fontFamily: fonts.ledger,
      fontSize: fs(13),
      fontVariant: ["tabular-nums"],
    },
    rowActions: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    miniAction: {
      borderColor: palette.lineStrong,
      borderRadius: 10,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 36,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    miniActionText: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
    },
    sheetHint: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(12),
    },
    rulesList: { gap: 8 },
    ruleItem: {
      alignItems: "center",
      borderColor: palette.line,
      borderRadius: 12,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
      padding: 12,
    },
    ruleCopy: { flex: 1, gap: 2, minWidth: 0 },
    ruleTitle: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    ruleMeta: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
    },
    hintCard: {
      borderColor: palette.line,
      borderRadius: 14,
      borderWidth: 1,
      gap: 4,
      padding: 12,
    },
    hintAmount: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(16),
    },
    hintMeta: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    hintReason: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
    },
  });
