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
              <View style={[styles.signal, { backgroundColor: signalColor }]} />
              <Text style={styles.label}>{item.label}</Text>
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

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      borderBottomColor: palette.line,
      borderBottomWidth: 1,
      flexDirection: "row",
      paddingVertical: 18,
    },
    containerStacked: {
      flexDirection: "column",
      gap: 12,
    },
    itemWrap: { flex: 1, flexDirection: "row", minWidth: 0 },
    itemWrapStacked: { flexDirection: "column", minWidth: 0 },
    divider: { backgroundColor: palette.line, marginHorizontal: 8, width: 1 },
    dividerStacked: {
      backgroundColor: palette.line,
      height: 1,
      marginBottom: 12,
      width: "100%",
    },
    item: { flex: 1, gap: 5, minWidth: 0 },
    itemStacked: { gap: 4, minWidth: 0 },
    signal: { height: 1, marginBottom: 2, width: 22 },
    label: {
      color: palette.textQuiet,
      fontFamily: fonts.ledger,
      fontSize: fs(8),
      letterSpacing: 0.8,
    },
    value: {
      color: palette.text,
      fontFamily: fonts.ledger,
      fontSize: fs(10),
      fontVariant: ["tabular-nums"],
    },
  });
