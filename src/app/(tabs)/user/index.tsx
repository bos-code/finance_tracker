import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { useTransactionDrafts } from "@/hooks/use-transaction-drafts";
import { useWorkspace } from "@/hooks/use-workspace";
import { ROUTES } from "@/navigation/route-names";
import { ProfileScreen } from "@/screens";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";

export default function ProfileRoute() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { workspace } = useWorkspace();
  const drafts = useTransactionDrafts(
    workspace?.id ?? "",
    { includeConfirmed: false, includeExpired: false },
    !!workspace?.id,
  );
  const openDrafts = drafts.data ?? [];
  const openCount = openDrafts.length;
  const readyCount = openDrafts.filter(
    (draft) => draft.lifecycle === "pending_confirmation",
  ).length;

  // Shortcuts sit in the page itself, never floating over settings rows.
  const shortcuts = (
    <View style={styles.shortcuts}>
      {readyCount > 0 ? (
        <Pressable
          accessibilityLabel={`Save ${readyCount} ready transaction drafts`}
          accessibilityRole="button"
          onPress={() => router.push(ROUTES.DRAFT_FINALIZE as never)}
          style={({ pressed }) => [
            styles.readyButton,
            { opacity: pressed ? 0.62 : 1 },
          ]}>
          <MaterialCommunityIcons
            color={palette.income}
            name="check-decagram-outline"
            size={22}
          />
          <Text style={styles.readyLabel}>Save ready drafts</Text>
          <View style={styles.readyCountBadge}>
            <Text style={styles.readyCountText}>{readyCount}</Text>
          </View>
        </Pressable>
      ) : null}

      <Pressable
        accessibilityLabel={
          openCount > 0
            ? `Review ${openCount} open transaction drafts`
            : "Create or review text drafts"
        }
        accessibilityRole="button"
        onPress={() => router.push(ROUTES.DRAFTS as never)}
        style={({ pressed }) => [
          styles.draftsButton,
          { opacity: pressed ? 0.62 : 1 },
        ]}>
        <MaterialCommunityIcons
          color={palette.onAction}
          name="text-box-search-outline"
          size={22}
        />
        <Text style={styles.draftsLabel}>Review / Create text draft</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countText}>{openCount}</Text>
        </View>
      </Pressable>
    </View>
  );

  return <ProfileScreen topSlot={shortcuts} />;
}

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    shortcuts: { gap: 10, marginBottom: 22 },
    draftsButton: {
      alignItems: "center",
      backgroundColor: palette.action,
      borderColor: palette.action,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    draftsLabel: {
      color: palette.onAction,
      flex: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(16),
      minWidth: 0,
    },
    countBadge: {
      alignItems: "center",
      backgroundColor: palette.onAction,
      borderRadius: 999,
      justifyContent: "center",
      minHeight: 28,
      minWidth: 28,
      paddingHorizontal: 8,
    },
    countText: {
      color: palette.action,
      fontFamily: fonts.ledgerBold,
      fontSize: fs(13),
    },
    readyButton: {
      alignItems: "center",
      backgroundColor: palette.surface,
      borderColor: palette.income,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    readyLabel: {
      color: palette.income,
      flex: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(16),
      minWidth: 0,
    },
    readyCountBadge: {
      alignItems: "center",
      backgroundColor: palette.income,
      borderRadius: 999,
      justifyContent: "center",
      minHeight: 28,
      minWidth: 28,
      paddingHorizontal: 8,
    },
    readyCountText: {
      color: palette.canvas,
      fontFamily: fonts.ledgerBold,
      fontSize: fs(13),
    },
  });
