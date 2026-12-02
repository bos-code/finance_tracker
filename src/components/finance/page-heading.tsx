import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles } from "@/theme/theme-context";

import { StyleSheet, Text, View } from "react-native";

function extractContextPill(eyebrow: string): string {
  const parts = eyebrow
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  const raw = parts[parts.length - 1] ?? eyebrow.trim();
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLocaleLowerCase();
}

export function PageHeading({
  description,
  eyebrow,
  title,
}: {
  description: string;
  eyebrow: string;
  title: string;
}) {
  const styles = useStyles(createStyles);
  const contextLabel = extractContextPill(eyebrow);

  return (
    <View style={styles.container}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>{title}</Text>
        {contextLabel ? (
          <View style={styles.contextPill}>
            <Text numberOfLines={1} style={styles.contextPillText}>
              {contextLabel}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.description}>{description}</Text>
    </View>
  );
}

const createStyles = ({ isDark, palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    container: { gap: 6, paddingBottom: 14, paddingTop: 8 },
    titleRow: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    title: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(30),
      letterSpacing: -0.6,
      lineHeight: lh(30, 36),
    },
    contextPill: {
      backgroundColor: withAlpha(palette.action, isDark ? 0.22 : 0.09),
      borderCurve: "continuous",
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    contextPillText: {
      color: palette.action,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(11),
    },
    description: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(13),
      lineHeight: lh(13, 19),
      maxWidth: 360,
    },
  });
