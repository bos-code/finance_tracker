import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";

import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";

export function PeriodNavigator({
  label,
  onNext,
  onPrevious,
}: {
  label: string;
  onNext: () => void;
  onPrevious: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <View style={styles.container}>
      <Pressable
        accessibilityLabel="Previous period"
        accessibilityRole="button"
        onPress={onPrevious}
        style={({ pressed }) => [
          styles.button,
          { opacity: pressed ? 0.62 : 1 },
        ]}>
        <MaterialCommunityIcons
          color={palette.textMuted}
          name="chevron-left"
          size={20}
        />
      </Pressable>
      <Text
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        numberOfLines={1}
        style={styles.label}>
        {label}
      </Text>
      <Pressable
        accessibilityLabel="Next period"
        accessibilityRole="button"
        onPress={onNext}
        style={({ pressed }) => [
          styles.button,
          { opacity: pressed ? 0.62 : 1 },
        ]}>
        <MaterialCommunityIcons
          color={palette.textMuted}
          name="chevron-right"
          size={20}
        />
      </Pressable>
    </View>
  );
}

const createStyles = ({ isDark, palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      alignItems: "center",
      flexDirection: "row",
      gap: 10,
      justifyContent: "space-between",
      minHeight: 54,
      paddingVertical: 6,
    },
    button: {
      alignItems: "center",
      backgroundColor: palette.surfaceRaised,
      borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.85),
      borderCurve: "continuous",
      borderRadius: 12,
      borderWidth: 1,
      elevation: isDark ? 0 : 1,
      justifyContent: "center",
      minHeight: 44,
      minWidth: 44,
      shadowColor: palette.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.16 : 0.04,
      shadowRadius: 4,
    },
    label: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(16),
      minWidth: 0,
      textAlign: "center",
    },
  });
