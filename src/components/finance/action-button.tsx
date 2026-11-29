import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { motion } from "@/theme/tokens";

import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { Pressable } from "@/components/ui/pressable";

type ButtonTone = "primary" | "quiet" | "danger";

export function ActionButton({
  disabled = false,
  icon,
  label,
  loading = false,
  onPress,
  style,
  tone = "primary",
}: {
  disabled?: boolean;
  icon?: string;
  label: string;
  loading?: boolean;
  onPress: () => void;
  style?: ViewStyle;
  tone?: ButtonTone;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const unavailable = disabled || loading;
  const foregroundColor =
    tone === "primary"
      ? palette.onAction
      : tone === "danger"
        ? palette.expense
        : palette.textMuted;

  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    if (unavailable) return;
    scale.value = withTiming(motion.pressScale, { duration: motion.press });
    opacity.value = withTiming(0.84, { duration: motion.press });
  };

  const handlePressOut = () => {
    scale.value = withTiming(1, { duration: motion.press });
    opacity.value = withTiming(1, { duration: motion.press });
  };

  return (
    <Animated.View style={[animatedStyle, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: loading, disabled: unavailable }}
        disabled={unavailable}
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={[
          styles.base,
          tone === "primary"
            ? styles.primary
            : tone === "danger"
              ? styles.danger
              : styles.quiet,
          unavailable ? styles.disabled : null,
        ]}>
        {loading ? (
          <ActivityIndicator color={foregroundColor} size="small" />
        ) : icon ? (
          <MaterialCommunityIcons
            color={foregroundColor}
            name={icon as never}
            size={19}
          />
        ) : null}
        <Text
          style={[
            styles.label,
            tone === "primary" ? styles.primaryLabel : styles.quietLabel,
            tone === "danger" ? styles.dangerLabel : null,
          ]}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
    base: {
      alignItems: "center",
      borderCurve: "continuous",
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    primary: { backgroundColor: palette.action, borderColor: palette.action },
    quiet: { backgroundColor: "transparent", borderColor: palette.lineStrong },
    danger: { backgroundColor: "transparent", borderColor: palette.expense },
    disabled: { opacity: 0.42 },
    label: {
      flexShrink: 1,
      fontFamily: fonts.bodyBold,
      fontSize: fs(15),
      textAlign: "center",
    },
    primaryLabel: { color: palette.onAction },
    quietLabel: { color: palette.textMuted },
    dangerLabel: { color: palette.expense },
  });
