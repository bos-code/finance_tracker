import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";

import { PixelRatio, StyleSheet, Text, View } from "react-native";

export type SummaryItem = {
  label: string;
  tone?: "default" | "income" | "expense";
  value: string;
};

export function SummaryRail({ items }: { items: SummaryItem[] }) {
  const { fontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const stacked = PixelRatio.getFontScale() >= 1.4 || fontScale >= 1.3;

  return (
    <View style={[styles.container, stacked ? styles.containerStacked : null]}>
      {items.map((item, index) => {
        const signalColor =
          item.tone === "income"
            ? palette.income
            : item.tone === "expense"
              ? palette.expense
              : palette.textQuiet;
        return (
          <View
            key={item.label}
            style={stacked ? styles.itemWrapStacked : styles.itemWrap}>
            {index > 0 ? (
              <View style={stacked ? styles.dividerStacked : styles.divider} />
            ) : null}
            <View style={stacked ? styles.itemStacked : styles.item}>
              <View style={styles.labelRow}>
                <View style={[styles.dot, { backgroundColor: signalColor }]} />
                <Text
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  numberOfLines={1}
                  style={styles.label}>
                  {item.label}
                </Text>
              </View>
              <Text
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                numberOfLines={1}
                style={styles.value}>
                {item.value}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const createStyles = ({ isDark, palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      backgroundColor: palette.surfaceRaised,
      borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
      borderCurve: "continuous",
      borderRadius: 16,
      borderWidth: 1,
      elevation: isDark ? 0 : 1,
      flexDirection: "row",
      marginVertical: 4,
      paddingHorizontal: 12,
      paddingVertical: 14,
      shadowColor: palette.black,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.18 : 0.04,
      shadowRadius: 8,
    },
    containerStacked: {
      flexDirection: "column",
      gap: 10,
    },
    itemWrap: { flex: 1, flexDirection: "row", minWidth: 0 },
    itemWrapStacked: { flexDirection: "column", minWidth: 0 },
    divider: {
      backgroundColor: withAlpha(palette.line, 0.75),
      marginHorizontal: 6,
      width: 1,
    },
    dividerStacked: {
      backgroundColor: withAlpha(palette.line, 0.75),
      height: 1,
      marginBottom: 10,
      width: "100%",
    },
    item: { flex: 1, gap: 4, minWidth: 0 },
    itemStacked: { gap: 4, minWidth: 0 },
    labelRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
    },
    dot: {
      borderRadius: 2.5,
      height: 5,
      width: 5,
    },
    label: {
      color: palette.textQuiet,
      flexShrink: 1,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(9),
      letterSpacing: 0,
    },
    value: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
      fontSize: fs(13),
      fontVariant: ["tabular-nums"],
    },
  });
