import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { UnifiedNumpad } from "@/components/ui/unified-numpad";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import { useAppLock } from "@/context/app-lock-context";
import { formatLockoutDuration } from "@/features/security/app-lock-policy";
import { useAuth } from "@/hooks/use-auth";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  PixelRatio,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

export function AppLockScreen() {
  const { fontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const {
    biometricLabel,
    biometricUnlock,
    disableLock,
    failClosedReason,
    isBiometricsSupported,
    lockoutUntilMs,
    retrySecurityCheck,
    unlock,
    useBiometrics,
  } = useAppLock();
  const { signOut, user } = useAuth();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [biometricPending, setBiometricPending] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [isRecovering, setIsRecovering] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const autoPromptedRef = useRef(false);

  const remainingLockoutMs =
    lockoutUntilMs !== null ? Math.max(0, lockoutUntilMs - nowMs) : 0;
  const isThrottled = remainingLockoutMs > 0;
  const canUseBiometrics =
    useBiometrics && isBiometricsSupported && !isThrottled && !failClosedReason;
  const compact =
    height < 760 || PixelRatio.getFontScale() >= 1.35 || fontScale >= 1.3;
  const biometricIcon = useMemo(
    () =>
      biometricLabel.toLocaleLowerCase().includes("face")
        ? "face-recognition"
        : "fingerprint",
    [biometricLabel],
  );

  useEffect(() => {
    if (!lockoutUntilMs || lockoutUntilMs <= Date.now()) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutUntilMs]);

  const triggerBiometricUnlock = useCallback(async () => {
    if (!canUseBiometrics || biometricPending || isUnlocking) return;
    setBiometricPending(true);
    setError(null);
    try {
      const unlocked = await biometricUnlock();
      if (!unlocked) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setError(
          `${biometricLabel} was canceled or unavailable. Enter your PIN to unlock.`,
        );
      }
    } finally {
      setBiometricPending(false);
    }
  }, [
    biometricLabel,
    biometricPending,
    biometricUnlock,
    canUseBiometrics,
    isUnlocking,
  ]);

  useEffect(() => {
    if (!canUseBiometrics || autoPromptedRef.current) return;
    autoPromptedRef.current = true;
    void triggerBiometricUnlock();
  }, [canUseBiometrics, triggerBiometricUnlock]);

  const handleChange = async (value: string) => {
    if (isUnlocking || biometricPending || isThrottled || failClosedReason) {
      return;
    }
    const digits = value.replace(/[^0-9]/g, "").slice(0, 4);
    setPin(digits);
    setError(null);
    if (digits.length !== 4) return;
    setIsUnlocking(true);
    try {
      const result = await unlock(digits);
      if (!result.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setNowMs(Date.now());
        setError(result.message ?? "Incorrect PIN. Try again.");
        setPin("");
      }
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRetrySecurity = async () => {
    if (isRetrying) return;
    setIsRetrying(true);
    setError(null);
    try {
      await retrySecurityCheck();
    } finally {
      setIsRetrying(false);
    }
  };

  const handlePasswordRecovery = async () => {
    if (isRecovering) return;
    if (!recoveryPassword.trim()) {
      setError("Enter your account password to reset App Lock.");
      return;
    }
    setIsRecovering(true);
    setError(null);
    try {
      await disableLock({ method: "password", password: recoveryPassword });
      setRecoveryPassword("");
    } catch (recoveryError) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(
        recoveryError instanceof Error
          ? recoveryError.message
          : "Could not verify account password.",
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert(
      "Sign out?",
      "You will return to sign in. Your device App Lock remains configured.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: async () => {
            await signOut();
          },
        },
      ],
    );
  };

  if (failClosedReason !== null) {
    const reasonTitle =
      failClosedReason === "corrupt_pin"
        ? "Stored PIN needs recovery."
        : "Security check failed.";
    const reasonBody =
      failClosedReason === "storage_error"
        ? "The device secure store could not be read. Protected financial screens remain locked until verification succeeds."
        : failClosedReason === "storage_unavailable"
          ? "Secure storage is unavailable on this device while App Lock is active. Protected screens remain locked."
          : "The stored App Lock credential is missing or corrupted. Retry secure storage or verify your account password to reset it.";

    return (
      <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
        <SignalThreads intensity="visible" />
        <ScrollView
          bounces={false}
          contentContainerStyle={[styles.intro, styles.recoveryIntro]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.topline}>
            <View style={styles.brandMark}>
              <MaterialCommunityIcons
                color={palette.text}
                name="finance"
                size={18}
              />
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>FINANCE TRACKER</Text>
              <Text style={styles.brandStatus}>APP LOCK / FAIL-CLOSED</Text>
            </View>
            <View style={styles.securityMark}>
              <MaterialCommunityIcons
                color={palette.expense}
                name="shield-alert-outline"
                size={19}
              />
            </View>
          </View>

          <View style={styles.heading}>
            <View
              style={[
                styles.headingThread,
                { backgroundColor: palette.expense },
              ]}
            />
            <Text style={[styles.title, compact ? styles.titleCompact : null]}>
              {reasonTitle}
            </Text>
            <Text style={styles.description}>{reasonBody}</Text>
          </View>

          {error ? (
            <View
              accessibilityLiveRegion="polite"
              style={[styles.statusLine, styles.statusLineError]}>
              <View
                style={[
                  styles.statusSignal,
                  { backgroundColor: palette.expense },
                ]}
              />
              <Text style={styles.statusText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.recoveryActions}>
            <ActionButton
              icon="refresh"
              label="Retry security check"
              loading={isRetrying}
              onPress={() => void handleRetrySecurity()}
            />

            {!UI_PREVIEW_ENABLED && Boolean(user?.email) ? (
              <View style={styles.recoveryCard}>
                <Text style={styles.recoveryLabel}>
                  RECOVER WITH ACCOUNT PASSWORD
                </Text>
                <FinanceField
                  autoCapitalize="none"
                  label="Account password"
                  onChangeText={setRecoveryPassword}
                  placeholder="Enter your Supabase password"
                  secureTextEntry
                  value={recoveryPassword}
                />
                <ActionButton
                  disabled={!recoveryPassword.trim() || isRecovering}
                  label="Verify password & reset App Lock"
                  loading={isRecovering}
                  onPress={() => void handlePasswordRecovery()}
                  tone="quiet"
                />
              </View>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={handleSignOut}
              style={({ pressed }) => [
                styles.signOutButton,
                { opacity: pressed ? 0.56 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.expense}
                name="logout"
                size={16}
              />
              <Text style={styles.signOutText}>Sign out</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const activeErrorMessage = isThrottled
    ? `Too many wrong PINs. Wait ${formatLockoutDuration(remainingLockoutMs)}.`
    : error;

  return (
    <SafeAreaView edges={["top"]} style={styles.safeArea}>
      <SignalThreads intensity="visible" />
      <View style={styles.container}>
        <ScrollView
          bounces={false}
          contentContainerStyle={[
            styles.intro,
            compact ? styles.introCompact : null,
          ]}
          showsVerticalScrollIndicator={false}
          style={styles.introScroll}>
          <View style={styles.topline}>
            <View style={styles.brandMark}>
              <MaterialCommunityIcons
                color={palette.text}
                name="finance"
                size={18}
              />
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>FINANCE TRACKER</Text>
              <Text style={styles.brandStatus}>APP LOCK / ACTIVE</Text>
            </View>
            <View style={styles.securityMark}>
              <MaterialCommunityIcons
                color={palette.signalMoss}
                name="shield-lock-outline"
                size={19}
              />
            </View>
          </View>

          <View style={styles.heading}>
            <View style={styles.headingThread} />
            <Text style={[styles.title, compact ? styles.titleCompact : null]}>
              Unlock the ledger.
            </Text>
            {!compact ? (
              <Text style={styles.description}>
                Enter the four-digit device PIN
                {canUseBiometrics
                  ? ` or use ${biometricLabel.toLocaleLowerCase()}`
                  : ""}
                . The credential is held in the platform secure store.
              </Text>
            ) : null}
          </View>

          <View
            accessibilityLabel={`${pin.length} of 4 PIN digits entered`}
            style={styles.pinRow}>
            {[0, 1, 2, 3].map((index) => {
              const filled = Boolean(pin[index]);
              const active = index === pin.length && pin.length < 4;
              return (
                <View
                  key={index}
                  style={[
                    styles.pinSlot,
                    active ? styles.pinSlotActive : null,
                    filled ? styles.pinSlotFilled : null,
                  ]}>
                  <View
                    style={[
                      styles.pinDot,
                      filled ? styles.pinDotFilled : null,
                    ]}
                  />
                </View>
              );
            })}
          </View>

          <View
            accessibilityLiveRegion="polite"
            style={[
              styles.statusLine,
              activeErrorMessage ? styles.statusLineError : null,
            ]}>
            <View
              style={[
                styles.statusSignal,
                {
                  backgroundColor: activeErrorMessage
                    ? palette.expense
                    : palette.signalMoss,
                },
              ]}
            />
            <Text style={styles.statusText}>
              {activeErrorMessage ??
                "The app locks again after leaving the foreground."}
            </Text>
          </View>

          {canUseBiometrics && !compact ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{
                busy: biometricPending,
                disabled: biometricPending || isUnlocking,
              }}
              disabled={biometricPending || isUnlocking}
              onPress={() => void triggerBiometricUnlock()}
              style={({ pressed }) => [
                styles.biometricButton,
                { opacity: pressed ? 0.58 : 1 },
              ]}>
              {biometricPending ? (
                <ActivityIndicator color={palette.textMuted} size="small" />
              ) : (
                <>
                  <MaterialCommunityIcons
                    color={palette.signalCyan}
                    name={biometricIcon}
                    size={18}
                  />
                  <Text style={styles.biometricText}>Use {biometricLabel}</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </ScrollView>

        <UnifiedNumpad
          biometricIconName={biometricIcon}
          biometricLabel={biometricLabel}
          bottomInset={Math.max(insets.bottom, 14)}
          footer={
            <View style={styles.footer}>
              <Pressable
                accessibilityRole="button"
                onPress={handleSignOut}
                style={({ pressed }) => [
                  styles.signOutButton,
                  { opacity: pressed ? 0.56 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.expense}
                  name="logout"
                  size={16}
                />
                <Text style={styles.signOutText}>Sign out instead</Text>
              </Pressable>
              <Text style={styles.footerCopy}>
                Signing out returns to sign-in without removing App Lock.
              </Text>
            </View>
          }
          maxLength={4}
          mode="pin"
          onBiometricPress={() => void triggerBiometricUnlock()}
          onChange={(value) => void handleChange(value)}
          pinPresentation="drawer"
          showBiometric={canUseBiometrics}
          subtitle="Enter the four device-local digits."
          title="Security keypad"
          value={pin}
        />
      </View>
    </SafeAreaView>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  safeArea: { backgroundColor: palette.canvas, flex: 1 },
  container: { flex: 1 },
  introScroll: { flex: 1 },
  intro: {
    alignSelf: "center",
    flexGrow: 1,
    justifyContent: "center",
    maxWidth: 520,
    paddingHorizontal: 22,
    paddingVertical: 18,
    width: "100%",
  },
  introCompact: { justifyContent: "flex-start", paddingTop: 10 },
  topline: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 58,
  },
  brandMark: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    marginRight: 11,
    width: 36,
  },
  brandCopy: { flex: 1, gap: 4 },
  brandName: {
    color: palette.text,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.65,
  },
  brandStatus: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
  },
  securityMark: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  heading: { marginTop: 20 },
  headingThread: {
    backgroundColor: palette.signalViolet,
    height: 1,
    marginBottom: 12,
    width: 54,
  },
  title: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(36),
    letterSpacing: -0.8,
  },
  titleCompact: { fontSize: fs(30) },
  description: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(10),
    lineHeight: lh(10, 16),
    marginTop: 8,
    maxWidth: 410,
  },
  pinRow: { flexDirection: "row", gap: 9, marginTop: 20 },
  pinSlot: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderRadius: 13,
    borderWidth: 1,
    flex: 1,
    height: 48,
    justifyContent: "center",
  },
  pinSlotActive: { borderColor: palette.lineStrong },
  pinSlotFilled: { backgroundColor: withAlpha(palette.tint, 0.035) },
  pinDot: {
    backgroundColor: palette.lineStrong,
    borderRadius: 4,
    height: 7,
    width: 7,
  },
  pinDotFilled: { backgroundColor: palette.text },
  statusLine: {
    alignItems: "stretch",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 44,
    paddingVertical: 12,
  },
  statusLineError: { borderBottomColor: withAlpha(palette.expense, 0.34) },
  statusSignal: { marginRight: 10, width: 1 },
  statusText: {
    color: palette.textQuiet,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(9),
    lineHeight: lh(9, 14),
  },
  biometricButton: {
    alignItems: "center",
    alignSelf: "flex-start",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    marginTop: 13,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  biometricText: {
    color: palette.textMuted,
    fontFamily: fonts.bodyBold,
    fontSize: fs(10),
  },
  footer: { gap: 8 },
  signOutButton: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    minHeight: 48,
  },
  signOutText: {
    color: palette.expense,
    fontFamily: fonts.bodyBold,
    fontSize: fs(10),
  },
  footerCopy: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(8),
    lineHeight: lh(8, 13),
    textAlign: "center",
  },
  recoveryIntro: {
    gap: 18,
    justifyContent: "flex-start",
    paddingVertical: 24,
  },
  recoveryActions: {
    gap: 14,
  },
  recoveryCard: {
    borderColor: palette.line,
    borderRadius: 15,
    borderWidth: 1,
    gap: 12,
    padding: 16,
  },
  recoveryLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.65,
  },
});
