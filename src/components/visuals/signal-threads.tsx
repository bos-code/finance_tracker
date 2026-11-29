import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { withAlpha } from "@/theme/colors";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

type SignalThreadsProps = {
  intensity?: "quiet" | "visible";
};

/**
 * A single, low-cost animated layer: color lives in thin traces while the
 * financial UI remains monochrome. The whole layer moves on transform only.
 */
export function SignalThreads({ intensity = "quiet" }: SignalThreadsProps) {
  const styles = useStyles(createStyles);
  const { effectsOpacity } = useTheme();
  const reduceMotion = useReducedMotion();
  const phase = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion || effectsOpacity <= 0) {
      cancelAnimation(phase);
      phase.set(0);
      return;
    }

    phase.set(withRepeat(withTiming(1, { duration: 14000 }), -1, true));
    return () => cancelAnimation(phase);
  }, [effectsOpacity, phase, reduceMotion]);

  // The user's "background effects" setting decides how strong the layer is.
  const layerOpacity = Math.min(
    0.4,
    effectsOpacity * (intensity === "visible" ? 1.05 : 0.78),
  );

  const motionStyle = useAnimatedStyle(() => ({
    opacity: layerOpacity,
    transform: [
      { translateX: interpolate(phase.value, [0, 1], [-8, 10]) },
      { translateY: interpolate(phase.value, [0, 1], [3, -6]) },
      { rotate: `${interpolate(phase.value, [0, 1], [-1.2, 1.2])}deg` },
    ],
  }));

  if (effectsOpacity <= 0) return null;

  return (
    <View pointerEvents="none" style={styles.clip}>
      <Animated.View style={[styles.field, motionStyle]}>
        <View style={[styles.thread, styles.threadAmber]} />
        <View style={[styles.thread, styles.threadViolet]} />
        <View style={[styles.thread, styles.threadCyan]} />
        <View style={styles.verticalSignal} />
        <View style={styles.signalNode} />
      </Animated.View>
    </View>
  );
}

const createStyles = ({ palette }: AppTheme) =>
  StyleSheet.create({
  clip: {
    ...StyleSheet.absoluteFillObject,
    overflow: "hidden",
  },
  field: {
    ...StyleSheet.absoluteFillObject,
  },
  thread: {
    borderCurve: "continuous",
    borderRadius: 999,
    borderWidth: 1,
    height: 150,
    position: "absolute",
    right: -180,
    width: 500,
  },
  threadAmber: {
    borderColor: withAlpha(palette.signalAmber, 0.18),
    top: 92,
    transform: [{ rotate: "-8deg" }],
  },
  threadViolet: {
    borderColor: withAlpha(palette.signalViolet, 0.15),
    top: 120,
    transform: [{ rotate: "-4deg" }],
  },
  threadCyan: {
    borderColor: withAlpha(palette.signalCyan, 0.12),
    top: 148,
    transform: [{ rotate: "1deg" }],
  },
  verticalSignal: {
    backgroundColor: withAlpha(palette.signalMoss, 0.2),
    height: 58,
    position: "absolute",
    right: 14,
    top: 96,
    width: 1,
  },
  signalNode: {
    backgroundColor: withAlpha(palette.signalAmber, 0.45),
    borderRadius: 3,
    height: 5,
    position: "absolute",
    right: 12,
    top: 152,
    width: 5,
  },
});
