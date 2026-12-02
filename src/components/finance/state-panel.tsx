import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";

import { MaterialCommunityIcons } from "@expo/vector-icons";
import { ActivityIndicator, PixelRatio, StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";

export function StatePanel({
  actionLabel,
  description,
  loading = false,
  onAction,
  title,
}: {
  actionLabel?: string;
  description: string;
  loading?: boolean;
  onAction?: () => void;
  title: string;
}) {
  const { fontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const largeFont =
    Math.max(fontScale, PixelRatio.getFontScale(), fontScale * PixelRatio.getFontScale()) >= 1.35;

  return (
    <View style={[styles.container, largeFont ? styles.containerWrap : null]}>
      {loading ? (
        <ActivityIndicator color={palette.textMuted} size="small" />
      ) : (
        <MaterialCommunityIcons
          color={palette.textQuiet}
          name="circle-slice-2"
          size={20}
        />
      )}
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      {actionLabel != null && actionLabel.length > 0 && onAction != null ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => [
            styles.action,
            { opacity: pressed ? 0.58 : 1 },
          ]}>
          <Text style={styles.actionText}>{actionLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = ({ isDark, palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    container: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
      borderCurve: "continuous",
      borderRadius: 18,
      borderWidth: 1,
      elevation: isDark ? 0 : 1,
      flexDirection: "row",
      gap: 12,
      minHeight: 88,
      padding: 16,
      shadowColor: palette.black,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.16 : 0.04,
      shadowRadius: 8,
    },
    containerWrap: {
      flexWrap: "wrap",
    },
    copy: { flex: 1, gap: 4, minWidth: 0 },
    title: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
      fontSize: fs(13),
    },
    description: {
      color: palette.textQuiet,
      fontFamily: fonts.body,
      fontSize: fs(11),
      lineHeight: lh(11, 16),
    },
    action: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 48,
      minWidth: 48,
      paddingHorizontal: 10,
    },
    actionText: {
      color: palette.textMuted,
      fontFamily: fonts.bodyBold,
      fontSize: fs(11),
      textDecorationLine: "underline",
    },
  });
