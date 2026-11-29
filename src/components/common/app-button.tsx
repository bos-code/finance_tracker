import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { radii, spacing, touchTarget } from "@/theme/tokens";
import { ActivityIndicator, StyleSheet, Text } from "react-native";
import { Pressable } from "@/components/ui/pressable";

type AppButtonProps = {
  title: string;
  onPress: () => void;
  isLoading?: boolean;
  disabled?: boolean;
};

export function AppButton({
  title,
  onPress,
  isLoading = false,
  disabled = false,
}: AppButtonProps) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const isDisabled = disabled || isLoading;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: isLoading, disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        isDisabled ? styles.buttonDisabled : styles.buttonActive,
        { opacity: pressed && !isDisabled ? 0.68 : 1 },
      ]}>
      {isLoading ? (
        <ActivityIndicator color={palette.textMuted} size="small" />
      ) : null}
      <Text
        style={[
          styles.label,
          isDisabled ? styles.labelDisabled : styles.labelActive,
        ]}>
        {isLoading ? "Please wait..." : title}
      </Text>
    </Pressable>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  button: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: radii.medium,
    flexDirection: "row",
    gap: spacing[2],
    justifyContent: "center",
    minHeight: touchTarget.min,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  buttonActive: {
    backgroundColor: palette.action,
  },
  buttonDisabled: {
    backgroundColor: palette.surfacePressed,
  },
  label: {
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(16),
    lineHeight: lh(16, 22),
    textAlign: "center",
  },
  labelActive: {
    color: palette.onAction,
  },
  labelDisabled: {
    color: palette.textMuted,
  },
});
