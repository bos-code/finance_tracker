import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";

import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import React, { useCallback, useMemo } from "react";
import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Pressable } from "@/components/ui/pressable";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>["name"];

interface UnifiedNumpadProps {
  value: string;
  onChange: (value: string) => void;
  onDone?: () => void;
  mode: "amount" | "pin";
  maxLength?: number;
  showBiometric?: boolean;
  onBiometricPress?: () => void;
  biometricLabel?: string;
  biometricIconName?: IconName;
  title?: string;
  subtitle?: string;
  pinPresentation?: "inline" | "drawer";
  footer?: ReactNode;
  bottomInset?: number;
}

const KEYS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  [".", "0", "backspace"],
];

const PIN_KEYS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["biometric", "0", "backspace"],
];

function getBiometricShortLabel(label?: string) {
  const normalized = label?.toLowerCase() ?? "";

  if (normalized.includes("face")) return "Face";
  if (normalized.includes("finger")) return "Touch";
  if (normalized.includes("iris")) return "Iris";

  return "Bio";
}

function KeyButton({
  val,
  onPress,
  mode,
  primaryColor,
  biometricLabel,
  biometricIconName,
  pinKeySize,
}: {
  val: string;
  onPress: (v: string) => void;
  mode: "amount" | "pin";
  primaryColor: string;
  biometricLabel?: string;
  biometricIconName?: IconName;
  pinKeySize: number;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  const isPinMode = mode === "pin";
  const isBackspace = val === "backspace";
  const isBiometric = val === "biometric";
  const isEmpty = val === "";
  const isActionKey = isBackspace || isBiometric;

  if (isEmpty) {
    return (
      <View
        importantForAccessibility="no"
        style={[
          styles.keyContainer,
          isPinMode && styles.pinKeyContainer,
          isPinMode
            ? {
                height: pinKeySize,
                width: pinKeySize,
              }
            : undefined,
        ]}
      />
    );
  }

  const keyAccessibilityLabel = isBackspace
    ? "Backspace"
    : isBiometric
      ? (biometricLabel ?? "Use biometrics")
      : val === "."
        ? "Decimal point"
        : val;

  const handlePressIn = () => {
    if (Platform.OS === "ios") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }

    if (!reduceMotion) {
      scale.value = withSpring(isPinMode ? 0.95 : 0.92, { damping: 12 });
    } else {
      scale.value = 1;
    }
    opacity.value = withTiming(0.82, { duration: 100 });
  };

  const handlePressOut = () => {
    if (!reduceMotion) {
      scale.value = withSpring(1);
    } else {
      scale.value = 1;
    }
    opacity.value = withTiming(1, { duration: 100 });
  };

  return (
    <View
      style={[
        styles.keyContainer,
        isPinMode && styles.pinKeyContainer,
        isPinMode
          ? {
              height: pinKeySize,
              width: pinKeySize,
            }
          : undefined,
      ]}
    >
      <Pressable
        accessibilityLabel={keyAccessibilityLabel}
        accessibilityRole="button"
        onPress={() => onPress(val)}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        style={{ flex: 1 }}>
        <Animated.View
          style={[
            styles.key,
            isPinMode ? styles.pinKey : styles.amountKey,
            isPinMode
              ? {
                  borderRadius: Math.round(pinKeySize * 0.32),
                  height: pinKeySize,
                  width: pinKeySize,
                }
              : undefined,
            !isActionKey ? styles.keyShadow : undefined,
            isPinMode && isActionKey ? styles.pinActionKey : undefined,
            isPinMode && isBiometric
              ? {
                  backgroundColor: `${primaryColor}14`,
                  borderColor: `${primaryColor}35`,
                }
              : undefined,
            style as any,
          ]}
        >
          {isBackspace ? (
            <View style={styles.pinActionContent}>
              <MaterialCommunityIcons name="backspace-outline" size={24} color={palette.textMuted} />
              {isPinMode ? (
                <Text maxFontSizeMultiplier={1.35} style={styles.pinActionLabel}>
                  Erase
                </Text>
              ) : null}
            </View>
          ) : isBiometric ? (
            <View style={styles.pinActionContent}>
              <MaterialCommunityIcons name={biometricIconName ?? "fingerprint"} size={24} color={primaryColor} />
              {isPinMode ? (
                <Text maxFontSizeMultiplier={1.35} style={[styles.pinActionLabel, { color: primaryColor }]}>
                  {getBiometricShortLabel(biometricLabel)}
                </Text>
              ) : null}
            </View>
          ) : (
            <Text
              maxFontSizeMultiplier={1.35}
              style={[
                styles.keyText,
                isPinMode
                  ? {
                      fontSize: pinKeySize >= 82 ? 30 : pinKeySize <= 68 ? 24 : 27,
                    }
                  : undefined,
                val === "." && styles.decimalKeyText,
              ]}
            >
              {val}
            </Text>
          )}
        </Animated.View>
      </Pressable>
    </View>
  );
}

export function UnifiedNumpad({
  value,
  onChange,
  onDone,
  mode,
  maxLength,
  showBiometric,
  onBiometricPress,
  biometricLabel,
  biometricIconName,
  title,
  subtitle,
  pinPresentation = "inline",
  footer,
  bottomInset = 0,
}: UnifiedNumpadProps) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const primary = palette.signalCyan;
  const isPinMode = mode === "pin";
  const isPinDrawer = isPinMode && pinPresentation === "drawer";
  const { height, width } = useWindowDimensions();
  const isCompact = height < 760;

  const pinKeySize = useMemo(() => {
    const widthBased = Math.floor((width - 76) / 3);
    if (height < 760) {
      const heightCap = height < 680 ? 64 : 68;
      return Math.max(60, Math.min(heightCap, widthBased));
    }
    return Math.max(72, Math.min(86, widthBased));
  }, [height, width]);

  const handlePress = useCallback(
    (key: string) => {
      const rawValue = (value || "").replace(/[^0-9.]/g, "");

      if (key === "backspace") {
        onChange(rawValue.slice(0, -1));
        return;
      }

      if (key === "biometric") {
        onBiometricPress?.();
        return;
      }

      if (maxLength && rawValue.length >= maxLength) return;

      if (mode === "amount") {
        if (key === "." && rawValue.includes(".")) return;
        onChange(rawValue + key);
        return;
      }

      if (key === ".") return;
      onChange(rawValue + key);
    },
    [maxLength, mode, onBiometricPress, onChange, value],
  );

  const keysToUse = useMemo(() => (isPinMode ? PIN_KEYS : KEYS), [isPinMode]);

  return (
    <View
      style={[
        styles.container,
        isPinMode && styles.pinContainer,
        isPinDrawer && styles.pinDrawerContainer,
        isPinDrawer && isCompact && styles.pinDrawerContainerCompact,
      ]}>
      {isPinDrawer ? (
        <View style={[styles.pinDrawerHandleWrap, isCompact && styles.pinDrawerHandleWrapCompact]}>
          <View style={styles.pinDrawerHandle} />
        </View>
      ) : null}

      {onDone ? (
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Done"
            accessibilityRole="button"
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onDone();
            }}
            style={({ pressed }) => [
              styles.doneButton,
              { opacity: pressed ? 0.56 : 1 },
            ]}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
      ) : null}

      {isPinMode && (title || subtitle) ? (
        <View
          style={[
            styles.pinHeader,
            isPinDrawer && styles.pinDrawerHeader,
            isCompact && styles.pinHeaderCompact,
            isPinDrawer && isCompact && styles.pinDrawerHeaderCompact,
          ]}>
          {title ? <Text style={styles.pinHeaderTitle}>{title}</Text> : null}
          {subtitle ? <Text style={styles.pinHeaderSubtitle}>{subtitle}</Text> : null}
        </View>
      ) : null}

      <View
        style={[
          styles.grid,
          !isPinMode && bottomInset > 0
            ? { paddingBottom: footer ? 12 : Math.max(bottomInset, 24) }
            : !isPinMode && footer
              ? { paddingBottom: 12 }
              : undefined,
          isPinMode && styles.pinGrid,
          isPinMode && isCompact && styles.pinGridCompact,
          isPinDrawer && styles.pinDrawerGrid,
          isPinDrawer && isCompact && styles.pinDrawerGridCompact,
        ]}>
        {keysToUse.map((row, index) => (
          <View
            key={`row-${index}`}
            style={[
              styles.row,
              isPinMode && styles.pinRow,
              isPinMode && isCompact && styles.pinRowCompact,
            ]}>
            {row.map((key, keyIndex) => {
              const val = key === "biometric" && !showBiometric ? "" : key;
              return (
                <KeyButton
                  key={`${key}-${index}-${keyIndex}`}
                  val={val}
                  onPress={handlePress}
                  mode={mode}
                  primaryColor={primary}
                  biometricLabel={biometricLabel}
                  biometricIconName={biometricIconName}
                  pinKeySize={pinKeySize}
                />
              );
            })}
          </View>
        ))}
      </View>

      {footer ? (
        <View
          style={[
            styles.pinFooter,
            isPinDrawer && styles.pinDrawerFooter,
            isPinDrawer && isCompact && styles.pinDrawerFooterCompact,
            !isPinMode && styles.amountFooter,
            bottomInset > 0
              ? {
                  paddingBottom: Math.max(bottomInset, isPinDrawer ? 14 : 16),
                }
              : undefined,
          ]}
        >
          {footer}
        </View>
      ) : isPinDrawer && bottomInset > 0 ? (
        <View style={{ height: Math.max(bottomInset, isCompact ? 10 : 14) }} />
      ) : null}
    </View>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  amountFooter: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  amountKey: {
    borderRadius: 15,
    minHeight: 60,
  },
  container: {
    backgroundColor: palette.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopColor: palette.lineStrong,
    borderTopWidth: 1,
    paddingTop: 8,
  },
  decimalKeyText: {
    fontSize: 32,
    includeFontPadding: false,
    lineHeight: 34,
    textAlign: "center",
  },
  doneButton: {
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 12,
  },
  doneText: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(16),
  },
  grid: {
    paddingBottom: 24,
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: 24,
    paddingVertical: 4,
  },
  key: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    flex: 1,
    justifyContent: "center",
  },
  keyContainer: {
    flex: 1,
    marginHorizontal: 6,
    minHeight: 60,
  },
  keyShadow: {
    borderColor: palette.line,
    borderWidth: 1,
  },
  keyText: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(24),
    fontVariant: ["tabular-nums"],
  },
  pinActionContent: {
    alignItems: "center",
    gap: 2,
    justifyContent: "center",
  },
  pinActionKey: {
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderWidth: 1,
  },
  pinActionLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(10),
    letterSpacing: 0.2,
  },
  pinContainer: {
    backgroundColor: "transparent",
    borderTopWidth: 0,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
    paddingTop: 0,
  },
  pinDrawerContainer: {
    backgroundColor: palette.surface,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopColor: palette.lineStrong,
    borderTopWidth: 1,
    paddingTop: 12,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: -12 },
    shadowOpacity: 0.24,
    shadowRadius: 24,
    elevation: 18,
  },
  pinDrawerContainerCompact: {
    paddingTop: 8,
  },
  pinDrawerFooter: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  pinDrawerFooterCompact: {
    paddingTop: 4,
  },
  pinDrawerGrid: {
    paddingBottom: 6,
    paddingHorizontal: 16,
  },
  pinDrawerGridCompact: {
    paddingBottom: 2,
  },
  pinDrawerHandle: {
    backgroundColor: palette.lineStrong,
    borderRadius: 999,
    height: 5,
    width: 46,
  },
  pinDrawerHandleWrap: {
    alignItems: "center",
    paddingBottom: 10,
  },
  pinDrawerHandleWrapCompact: {
    paddingBottom: 6,
  },
  pinDrawerHeader: {
    paddingBottom: 18,
    paddingHorizontal: 20,
  },
  pinDrawerHeaderCompact: {
    paddingBottom: 10,
  },
  pinFooter: {
    gap: 10,
  },
  pinGrid: {
    alignItems: "center",
    gap: 12,
    paddingBottom: 8,
    paddingHorizontal: 0,
  },
  pinGridCompact: {
    gap: 8,
    paddingBottom: 4,
  },
  pinHeader: {
    alignItems: "center",
    paddingBottom: 14,
    paddingHorizontal: 16,
  },
  pinHeaderCompact: {
    paddingBottom: 10,
  },
  pinHeaderSubtitle: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(13),
    lineHeight: lh(13, 18),
    textAlign: "center",
  },
  pinHeaderTitle: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(14),
    marginBottom: 6,
    textAlign: "center",
  },
  pinKey: {
    borderColor: palette.lineStrong,
    borderWidth: 1,
  },
  pinKeyContainer: {
    flex: 0,
    marginHorizontal: 0,
  },
  pinRow: {
    gap: 12,
    justifyContent: "center",
    marginBottom: 0,
  },
  pinRowCompact: {
    gap: 10,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 12,
  },
});
