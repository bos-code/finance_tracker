import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { radii, spacing, touchTarget } from "@/theme/tokens";
import { forwardRef, type ComponentRef } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";

type AppInputProps = TextInputProps & {
  label: string;
  error?: string;
};

export const AppInput = forwardRef<ComponentRef<typeof TextInput>, AppInputProps>(
  ({ label, error, placeholderTextColor, style, ...props }, ref) => {
    const { palette } = useTheme();
    const styles = useStyles(createStyles);

    return (
      <View>
        <Text style={styles.label}>{label}</Text>
        <TextInput
          ref={ref}
          placeholderTextColor={placeholderTextColor ?? palette.textQuiet}
          style={[styles.input, error ? styles.inputError : null, style]}
          {...props}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    );
  },
);

AppInput.displayName = "AppInput";

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  label: {
    color: palette.textMuted,
    fontFamily: fonts.bodyMedium,
    fontSize: fs(14),
    lineHeight: lh(14, 20),
    marginBottom: spacing[2],
  },
  input: {
    backgroundColor: palette.surfaceRaised,
    borderColor: palette.lineStrong,
    borderCurve: "continuous",
    borderRadius: radii.medium,
    borderWidth: 1,
    color: palette.text,
    fontFamily: fonts.body,
    fontSize: fs(16),
    minHeight: touchTarget.min,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  inputError: {
    borderColor: palette.expense,
  },
  error: {
    color: palette.expense,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 16),
    marginTop: spacing[1],
  },
});
