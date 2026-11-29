import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import { useAuth } from "@/hooks/use-auth";
import { ROUTES } from "@/navigation/route-names";
import { withAlpha } from "@/theme/colors";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { SafeAreaView } from "react-native-safe-area-context";

const ONBOARDING_COMPLETE_KEY = "@finance_tracker_onboarding_complete";

const STEPS = [
  {
    body: "See the current position, what moved recently, and the exact entries behind every total.",
    eyebrow: "POSITION / 01",
    icon: "chart-timeline-variant-shimmer",
    points: ["Living monthly position", "Exact ledger movement"],
    signal: "signalCyan",
    title: "Know what changed.",
  },
  {
    body: "Record income and outflow in a few deliberate steps. Offline writes remain visible until they sync.",
    eyebrow: "CAPTURE / 02",
    icon: "pencil-plus-outline",
    points: ["Offline-safe capture", "Clear pending status"],
    signal: "signalAmber",
    title: "Capture without friction.",
  },
  {
    body: "Your record is user-scoped. Receipts stay private, and extracted or automated fields require review before they apply.",
    eyebrow: "CONTROL / 03",
    icon: "shield-lock-outline",
    points: ["Private by default", "Review before automation"],
    signal: "signalMoss",
    title: "Keep control of the record.",
  },
] as const;

export default function OnboardingScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { height } = useWindowDimensions();
  const { isBootstrapping, user } = useAuth();
  const [stepIndex, setStepIndex] = useState(0);
  const [isReady, setIsReady] = useState(UI_PREVIEW_ENABLED);
  const [isFinishing, setIsFinishing] = useState(false);
  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;
  const compact = height < 760;

  useEffect(() => {
    if (UI_PREVIEW_ENABLED || isBootstrapping) return;
    let mounted = true;
    const restore = async () => {
      try {
        const complete = await AsyncStorage.getItem(ONBOARDING_COMPLETE_KEY);
        if (!mounted) return;
        if (complete === "1") {
          router.replace(user ? ROUTES.TABS_HOME : ROUTES.AUTH);
          return;
        }
      } catch {
        // Storage failure should not trap someone on a blank launch screen.
      } finally {
        if (mounted) setIsReady(true);
      }
    };
    void restore();
    return () => {
      mounted = false;
    };
  }, [isBootstrapping, user]);

  const finish = async () => {
    if (isFinishing) return;
    setIsFinishing(true);
    try {
      await AsyncStorage.setItem(ONBOARDING_COMPLETE_KEY, "1");
    } catch {
      // Storage failure should not block entering the app.
    } finally {
      router.replace(user ? ROUTES.TABS_HOME : ROUTES.AUTH);
    }
  };

  const continueFlow = () => {
    if (isFinishing) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (isLast) {
      void finish();
      return;
    }
    setStepIndex((current) => Math.min(current + 1, STEPS.length - 1));
  };

  if (!isReady) {
    return (
      <SafeAreaView edges={["top", "bottom"]} style={styles.loading}>
        <SignalThreads intensity="visible" />
        <View style={styles.loadingMark}>
          <MaterialCommunityIcons
            color={palette.text}
            name="finance"
            size={24}
          />
        </View>
        <Text style={styles.loadingTitle}>FINANCE TRACKER</Text>
        <Text style={styles.loadingMeta}>JOHNDERA / PERSONAL LEDGER</Text>
        <Text style={styles.loadingTagline}>Preparing your private record</Text>
        <ActivityIndicator
          accessibilityLabel="Preparing Finance Tracker"
          color={palette.action}
          size="small"
          style={styles.loadingSpinner}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
      <SignalThreads intensity="visible" />
      <View style={styles.container}>
        <View style={styles.topbar}>
          <View style={styles.brandMark}>
            <MaterialCommunityIcons
              color={palette.text}
              name="finance"
              size={19}
            />
          </View>
          <View style={styles.brandCopy}>
            <Text style={styles.brandName}>FINANCE TRACKER</Text>
            <Text style={styles.brandMeta}>JOHNDERA / PERSONAL LEDGER</Text>
          </View>
          {!isLast ? (
            <Pressable
              accessibilityLabel="Skip onboarding"
              accessibilityRole="button"
              accessibilityState={{ disabled: isFinishing }}
              disabled={isFinishing}
              onPress={() => void finish()}
              style={({ pressed }) => [
                styles.skip,
                { opacity: isFinishing ? 0.45 : pressed ? 0.5 : 1 },
              ]}>
              <Text style={styles.skipText}>Skip</Text>
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          bounces={false}
          contentContainerStyle={[
            styles.main,
            compact ? styles.mainCompact : null,
          ]}
          showsVerticalScrollIndicator={false}
          style={styles.mainScroll}>
          <View
            style={[
              styles.visualField,
              compact ? styles.visualFieldCompact : null,
            ]}>
            <View
              style={[styles.visualThread, { backgroundColor: palette[step.signal] }]}
            />
            <View
              style={[
                styles.visualOrbitLarge,
                compact ? styles.visualOrbitLargeCompact : null,
              ]}
            />
            <View
              style={[
                styles.visualOrbitSmall,
                compact ? styles.visualOrbitSmallCompact : null,
              ]}
            />
            <View
              style={[
                styles.visualMark,
                compact ? styles.visualMarkCompact : null,
              ]}>
              <MaterialCommunityIcons
                color={palette.text}
                name={step.icon}
                size={compact ? 26 : 32}
              />
            </View>
            <Text style={styles.visualIndex}>
              {(stepIndex + 1).toString().padStart(2, "0")}
            </Text>
          </View>

          <View style={styles.copy}>
            <View style={styles.eyebrowRow}>
              <View style={[styles.copyThread, { backgroundColor: palette[step.signal] }]} />
              <Text style={styles.eyebrow}>{step.eyebrow}</Text>
            </View>
            <Text maxFontSizeMultiplier={1.45} style={styles.title}>
              {step.title}
            </Text>
            <Text style={styles.body}>{step.body}</Text>

            <View style={styles.points}>
              {step.points.map((point, index) => (
                <View key={point} style={styles.point}>
                  <Text style={styles.pointIndex}>
                    {(index + 1).toString().padStart(2, "0")}
                  </Text>
                  <View style={styles.pointRule} />
                  <Text style={styles.pointText}>{point}</Text>
                </View>
              ))}
            </View>

            {isLast ? (
              <Text style={styles.colophon}>CRAFTED BY JOHNDERA</Text>
            ) : null}
          </View>
        </ScrollView>

        <View style={styles.bottom}>
          <View
            accessible
            accessibilityLabel={`Step ${stepIndex + 1} of ${STEPS.length}: ${step.title}`}
            style={styles.progress}>
            {STEPS.map((item, index) => (
              <View
                key={item.eyebrow}
                style={[
                  styles.progressTrack,
                  index <= stepIndex
                    ? { backgroundColor: index === stepIndex ? palette[step.signal] : palette.textMuted }
                    : null,
                ]}
              />
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isFinishing, busy: isFinishing }}
            disabled={isFinishing}
            onPress={continueFlow}
            style={({ pressed }) => [
              styles.continueButton,
              { opacity: isFinishing ? 0.65 : pressed ? 0.72 : 1 },
            ]}>
            <Text style={styles.continueText}>
              {isLast ? "Enter Finance Tracker" : "Continue"}
            </Text>
            <MaterialCommunityIcons
              color={palette.onAction}
              name="arrow-right"
              size={18}
            />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  loading: {
    alignItems: "center",
    backgroundColor: palette.canvas,
    flex: 1,
    gap: 6,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  loadingMark: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.lineStrong,
    borderRadius: 16,
    borderWidth: 1,
    height: 52,
    justifyContent: "center",
    marginBottom: 8,
    width: 52,
  },
  loadingTitle: {
    color: palette.text,
    fontFamily: fonts.ledger,
    fontSize: fs(11),
    letterSpacing: 1.1,
  },
  loadingMeta: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.7,
  },
  loadingTagline: {
    color: palette.textMuted,
    fontFamily: fonts.editorialItalic,
    fontSize: fs(14),
    marginTop: 6,
  },
  loadingSpinner: {
    marginTop: 14,
  },
  safeArea: { backgroundColor: palette.canvas, flex: 1 },
  container: {
    alignSelf: "center",
    flex: 1,
    maxWidth: 720,
    paddingHorizontal: 24,
    width: "100%",
  },
  topbar: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 78,
    paddingVertical: 10,
  },
  brandMark: {
    alignItems: "center",
    borderColor: palette.lineStrong,
    borderRadius: 13,
    borderWidth: 1,
    height: 42,
    justifyContent: "center",
    marginRight: 12,
    width: 42,
  },
  brandCopy: { flex: 1, gap: 4 },
  brandName: {
    color: palette.text,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    letterSpacing: 0.75,
  },
  brandMeta: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.4,
  },
  skip: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 12,
  },
  skipText: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  mainScroll: { flex: 1 },
  main: { flexGrow: 1, justifyContent: "center", paddingVertical: 22 },
  mainCompact: { paddingVertical: 14 },
  visualField: {
    alignSelf: "center",
    height: 176,
    justifyContent: "center",
    marginBottom: 26,
    position: "relative",
    width: 220,
  },
  visualFieldCompact: {
    height: 132,
    marginBottom: 18,
  },
  visualThread: {
    height: 1,
    left: 0,
    position: "absolute",
    right: 0,
    top: "50%",
  },
  visualOrbitLarge: {
    borderColor: palette.lineStrong,
    borderRadius: 82,
    borderWidth: 1,
    height: 164,
    left: 28,
    position: "absolute",
    top: 6,
    transform: [{ rotate: "-8deg" }],
    width: 164,
  },
  visualOrbitLargeCompact: {
    borderRadius: 62,
    height: 124,
    left: 48,
    top: 4,
    width: 124,
  },
  visualOrbitSmall: {
    borderColor: withAlpha(palette.signalViolet, 0.34),
    borderRadius: 59,
    borderWidth: 1,
    height: 118,
    left: 51,
    position: "absolute",
    top: 29,
    transform: [{ rotate: "12deg" }],
    width: 118,
  },
  visualOrbitSmallCompact: {
    borderRadius: 45,
    height: 90,
    left: 65,
    top: 21,
    width: 90,
  },
  visualMark: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.lineStrong,
    borderRadius: 28,
    borderWidth: 1,
    height: 76,
    justifyContent: "center",
    left: 72,
    position: "absolute",
    top: 50,
    width: 76,
  },
  visualMarkCompact: {
    borderRadius: 22,
    height: 62,
    left: 79,
    top: 35,
    width: 62,
  },
  visualIndex: {
    bottom: 12,
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    position: "absolute",
    right: 8,
  },
  copy: { gap: 12 },
  eyebrowRow: { alignItems: "center", flexDirection: "row", gap: 10 },
  copyThread: { height: 1, width: 36 },
  eyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.8,
  },
  title: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(41),
    letterSpacing: -0.9,
    lineHeight: lh(41, 47),
  },
  body: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 19),
    maxWidth: 540,
  },
  points: { marginTop: 8 },
  point: {
    alignItems: "center",
    borderTopColor: palette.line,
    borderTopWidth: 1,
    flexDirection: "row",
    minHeight: 44,
    paddingVertical: 8,
  },
  pointIndex: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    width: 25,
  },
  pointRule: { backgroundColor: palette.lineStrong, height: 1, marginRight: 10, width: 20 },
  pointText: {
    color: palette.textMuted,
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(10),
  },
  colophon: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 1.1,
    marginTop: 6,
  },
  bottom: { paddingBottom: 18, paddingTop: 10 },
  progress: { flexDirection: "row", gap: 7, marginBottom: 16 },
  progressTrack: { backgroundColor: palette.line, flex: 1, height: 2 },
  continueButton: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderRadius: 15,
    flexDirection: "row",
    justifyContent: "center",
    minHeight: 54,
    paddingHorizontal: 20,
  },
  continueText: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
    marginRight: 10,
  },
});
