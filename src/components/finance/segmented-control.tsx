import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles } from "@/theme/theme-context";

import { StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";

export type SegmentOption<T extends string> = {
  label: string;
  value: T;
};

export function SegmentedControl<T extends string>({
  accessibilityLabel,
  onChange,
  options,
  value,
}: {
  accessibilityLabel: string;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  value: T;
}) {
  const styles = useStyles(createStyles);
  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.container}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => [
              styles.option,
              selected ? styles.optionSelected : null,
              { opacity: pressed ? 0.72 : 1 },
            ]}>
            <Text
              adjustsFontSizeToFit
              maxFontSizeMultiplier={1.35}
              minimumFontScale={0.75}
              numberOfLines={1}
              style={[
                styles.label,
                selected ? styles.labelSelected : null,
              ]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const createStyles = ({ isDark, palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    container: {
      backgroundColor: isDark
        ? palette.surface
        : withAlpha(palette.line, 0.55),
      borderColor: withAlpha(palette.line, 0.8),
      borderCurve: "continuous",
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 4,
      padding: 4,
    },
    option: {
      alignItems: "center",
      borderCurve: "continuous",
      borderRadius: 10,
      flex: 1,
      justifyContent: "center",
      minHeight: 42,
      minWidth: 0,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    // Elevated capsule thumb on soft track, keeping sharp contrast on light & dark themes.
    optionSelected: {
      backgroundColor: palette.surfaceRaised,
      elevation: isDark ? 0 : 1,
      shadowColor: palette.black,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: isDark ? 0.2 : 0.06,
      shadowRadius: 4,
    },
    label: {
      color: palette.textMuted,
      fontFamily: fonts.bodySemiBold,
      fontSize: fs(13),
      textAlign: "center",
    },
    labelSelected: {
      color: palette.text,
      fontFamily: fonts.bodyBold,
    },
  });
