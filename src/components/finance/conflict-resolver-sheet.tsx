import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { ActionButton } from "@/components/finance/action-button";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { StatePanel } from "@/components/finance/state-panel";
import { ALL_CATEGORIES } from "@/constants/categories";
import { summarizePendingOpLocalChange } from "@/features/transactions/offline-queue";
import type { PendingOp } from "@/services/offline/pending-op";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { displayCurrencyForCode, formatMoney } from "@/utils/money";

function operationTypeLabel(op: PendingOp) {
  if (op.opType === "create") return "New entry";
  if (op.opType === "delete") return "Delete entry";
  return "Edit entry";
}

function formatServerSummary(op: PendingOp) {
  const server = op.conflictDetail?.serverTransaction ?? null;
  if (!server) {
    return {
      detail: "Server record was deleted or could not be fetched.",
      meta: "No active server version",
    };
  }
  if (server.lifecycle === "deleted") {
    return {
      detail: "This entry was deleted on another device.",
      meta: `Deleted · Rev ${server.revision}`,
    };
  }
  const currency = displayCurrencyForCode(server.currency_code || "USD");
  const category = ALL_CATEGORIES[server.category_id]?.label ?? server.category_id;
  const kind = server.type === "Revenue" ? "Income" : "Outflow";
  const sign = server.type === "Revenue" ? "+" : "−";
  const noteText = server.note ? ` · ${server.note}` : "";
  return {
    detail: `${kind} ${sign}${formatMoney(server.amount, currency)} · ${category}${noteText}`,
    meta: `${server.transaction_date} · Rev ${server.revision}`,
  };
}

function formatLocalSummary(op: PendingOp) {
  if (op.opType === "create") {
    const data = op.payload.data;
    const currency = displayCurrencyForCode(data.currency_code || "USD");
    const category = ALL_CATEGORIES[data.category_id]?.label ?? data.category_id;
    const kind = data.type === "Revenue" ? "Income" : "Outflow";
    const sign = data.type === "Revenue" ? "+" : "−";
    const noteText = data.note ? ` · ${data.note}` : "";
    return {
      detail: `${kind} ${sign}${formatMoney(data.amount, currency)} · ${category}${noteText}`,
      meta: `${data.transaction_date} · Unsynced create`,
    };
  }

  if (op.opType === "delete") {
    return {
      detail: "Delete this entry from the ledger",
      meta: `${op.payload.transactionDate || "Unknown date"} · Expected rev ${op.payload.expectedRevision ?? "any"}`,
    };
  }

  const summary =
    op.conflictDetail?.localSummary || summarizePendingOpLocalChange(op);
  return {
    detail: summary,
    meta: `${op.payload.transactionDate || "Unknown date"} · Expected rev ${op.payload.expectedRevision ?? "any"}`,
  };
}

export function ConflictResolverSheet({
  conflicts,
  onAcceptServer,
  onClose,
  onKeepLocal,
  visible,
}: {
  conflicts: PendingOp[];
  onAcceptServer: (opId: string) => Promise<void>;
  onClose: () => void;
  onKeepLocal: (opId: string) => Promise<void>;
  visible: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const [busyState, setBusyState] = useState<{
    action: "local" | "server";
    opId: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleResolve = async (opId: string, action: "local" | "server") => {
    setErrorMessage(null);
    setBusyState({ action, opId });
    try {
      if (action === "server") {
        await onAcceptServer(opId);
      } else {
        await onKeepLocal(opId);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Could not apply conflict resolution. Try again.",
      );
    } finally {
      setBusyState(null);
    }
  };

  return (
    <FinanceSheet
      description="These local sync operations could not be applied because the server record changed first."
      onClose={onClose}
      title="Resolve sync conflicts"
      visible={visible}>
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

      {conflicts.length === 0 ? (
        <View style={styles.emptyWrap}>
          <StatePanel
            description="Every conflicted sync operation has been resolved."
            title="No sync conflicts"
          />
          <ActionButton label="Done" onPress={onClose} tone="quiet" />
        </View>
      ) : (
        <View style={styles.list}>
          {conflicts.map((operation) => {
            const localCopy = formatLocalSummary(operation);
            const serverCopy = formatServerSummary(operation);
            const isOpBusy = busyState?.opId === operation.id;
            return (
              <View key={operation.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={styles.conflictBadge}>
                    <MaterialCommunityIcons
                      color={palette.expense}
                      name="alert-octagon-outline"
                      size={14}
                    />
                    <Text style={styles.conflictBadgeText}>CONFLICT</Text>
                  </View>
                  <Text style={styles.opTypeText}>
                    {operationTypeLabel(operation)}
                  </Text>
                </View>

                {operation.lastError?.message ? (
                  <Text style={styles.reasonText}>
                    {operation.lastError.message}
                  </Text>
                ) : null}

                <View style={styles.compareGrid}>
                  <View style={styles.compareBox}>
                    <Text style={styles.compareLabel}>YOUR DEVICE</Text>
                    <Text style={styles.compareDetail}>{localCopy.detail}</Text>
                    <Text style={styles.compareMeta}>{localCopy.meta}</Text>
                  </View>

                  <View style={styles.compareBox}>
                    <Text style={styles.compareLabel}>SERVER VERSION</Text>
                    <Text style={styles.compareDetail}>{serverCopy.detail}</Text>
                    <Text style={styles.compareMeta}>{serverCopy.meta}</Text>
                  </View>
                </View>

                <View style={styles.actions}>
                  <ActionButton
                    disabled={busyState !== null}
                    icon="cloud-download-outline"
                    label="Use server version"
                    loading={isOpBusy && busyState?.action === "server"}
                    onPress={() => void handleResolve(operation.id, "server")}
                    tone="quiet"
                  />
                  <ActionButton
                    disabled={busyState !== null}
                    icon="cloud-upload-outline"
                    label="Keep my changes (re-sync)"
                    loading={isOpBusy && busyState?.action === "local"}
                    onPress={() => void handleResolve(operation.id, "local")}
                    tone="primary"
                  />
                </View>
              </View>
            );
          })}
        </View>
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
      borderCurve: "continuous",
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
    emptyWrap: {
      gap: 16,
    },
    list: {
      gap: 16,
    },
    card: {
      backgroundColor: palette.surfaceRaised,
      borderColor: palette.lineStrong,
      borderCurve: "continuous",
      borderRadius: 18,
      borderWidth: 1,
      gap: 12,
      padding: 16,
    },
    cardHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    conflictBadge: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.expense, 0.14),
      borderColor: withAlpha(palette.expense, 0.35),
      borderCurve: "continuous",
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: "row",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    conflictBadgeText: {
      color: palette.expense,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
      letterSpacing: 0.6,
    },
    opTypeText: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(12),
    },
    reasonText: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 17),
    },
    compareGrid: {
      gap: 10,
    },
    compareBox: {
      backgroundColor: palette.surface,
      borderColor: palette.line,
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      gap: 4,
      padding: 12,
    },
    compareLabel: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.6,
    },
    compareDetail: {
      color: palette.text,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
      lineHeight: lh(13, 18),
    },
    compareMeta: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(9),
    },
    actions: {
      gap: 10,
      marginTop: 2,
    },
  });
