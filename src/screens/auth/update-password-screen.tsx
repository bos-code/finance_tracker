import { AuthShell } from "@/components/auth/auth-shell";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { Pressable } from "@/components/ui/pressable";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import {
  establishRecoverySessionFromUrl,
  isExpiredOrInvalidRecoveryError,
  isRecoveryUrlConsumed,
  parseRecoveryDeepLink,
  parseRecoveryRouteParams,
  type RecoveryRouteParams,
} from "@/features/auth/recovery-links";
import { useAuth } from "@/hooks/use-auth";
import { ROUTES } from "@/navigation/route-names";
import {
  supabaseExchangeRecoveryCode,
  supabaseGetSession,
  supabaseSetRecoverySession,
} from "@/services/supabase/auth-service";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { isStrongPassword } from "@/utils/validators";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { router } from "expo-router";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

function VisibilityButton({
  onPress,
  visible,
}: {
  onPress: () => void;
  visible: boolean;
}) {
  const { palette } = useTheme();
  return (
    <Pressable
      accessibilityLabel={visible ? "Hide password" : "Show password"}
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => ({
        alignItems: "center",
        justifyContent: "center",
        minHeight: 48,
        minWidth: 48,
        opacity: pressed ? 0.5 : 1,
      })}>
      <MaterialCommunityIcons
        color={palette.textMuted}
        name={visible ? "eye-off-outline" : "eye-outline"}
        size={22}
      />
    </Pressable>
  );
}

type PasswordFieldErrors = {
  confirmPassword?: string;
  password?: string;
};

type RecoveryScreenState =
  | "checking"
  | "ready"
  | "expired"
  | "missing_session"
  | "network_error"
  | "success";

export type UpdatePasswordScreenProps = {
  incomingUrl?: string | null;
  initialUrlResolved?: boolean;
  routeParams?: RecoveryRouteParams;
};

function readRouteEmail(params?: RecoveryRouteParams): string | undefined {
  const raw = params?.email;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === "string" && raw[0].trim()) {
    return raw[0].trim();
  }
  return undefined;
}

export function UpdatePasswordScreen({
  incomingUrl: propIncomingUrl,
  initialUrlResolved: propInitialUrlResolved,
  routeParams,
}: UpdatePasswordScreenProps = {}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { signOut, updatePassword } = useAuth();

  const [standaloneUrl, setStandaloneUrl] = useState<string | null>(null);
  const [standaloneResolved, setStandaloneResolved] = useState(false);

  const managesOwnLinking = propInitialUrlResolved === undefined;
  const activeIncomingUrl = managesOwnLinking ? standaloneUrl : propIncomingUrl;
  const activeUrlResolved = managesOwnLinking
    ? standaloneResolved
    : propInitialUrlResolved;

  const [recoveryState, setRecoveryState] =
    useState<RecoveryScreenState>("checking");
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const confirmPasswordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const handledUrlRef = useRef<string | null>(null);

  const prefilledEmail = useMemo(() => readRouteEmail(routeParams), [routeParams]);
  const parsedRouteParams = useMemo(
    () => parseRecoveryRouteParams(routeParams),
    [routeParams],
  );

  useEffect(() => {
    if (!managesOwnLinking) return;
    let active = true;

    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (!active) return;
        setStandaloneUrl(initialUrl);
        setStandaloneResolved(true);
      })
      .catch(() => {
        if (!active) return;
        setStandaloneResolved(true);
      });

    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (!active) return;
      setStandaloneUrl(url);
      setStandaloneResolved(true);
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [managesOwnLinking]);

  useEffect(() => {
    if (!activeUrlResolved) return;
    let cancelled = false;

    const verifyRecoveryAccess = async () => {
      const parsedFromUrl = parseRecoveryDeepLink(activeIncomingUrl);
      const hasUrlCandidate =
        Boolean(activeIncomingUrl) && parsedFromUrl.kind !== "none";
      const candidateKey = hasUrlCandidate
        ? `${activeIncomingUrl}#retry=${retryNonce}`
        : null;

      if (hasUrlCandidate && activeIncomingUrl) {
        if (parsedFromUrl.kind === "error") {
          if (!cancelled) {
            setRecoveryNotice(parsedFromUrl.message);
            setRecoveryState("expired");
          }
          return;
        }

        if (UI_PREVIEW_ENABLED) {
          if (!cancelled) {
            setRecoveryNotice(null);
            setRecoveryState("ready");
          }
          return;
        }

        if (isRecoveryUrlConsumed(activeIncomingUrl)) {
          try {
            const existingSession = await supabaseGetSession();
            if (cancelled) return;
            if (existingSession) {
              setRecoveryNotice(null);
              setRecoveryState("ready");
            } else {
              setRecoveryNotice(
                "This password reset link has already been used or expired. Request a new reset link.",
              );
              setRecoveryState("expired");
            }
          } catch {
            if (cancelled) return;
            setRecoveryNotice(
              "Could not confirm your reset session. Check your connection and try again.",
            );
            setRecoveryState("network_error");
          }
          return;
        }

        if (handledUrlRef.current !== candidateKey) {
          handledUrlRef.current = candidateKey;
          if (!cancelled) {
            setRecoveryState("checking");
            setRecoveryNotice(null);
          }

          const result = await establishRecoverySessionFromUrl({
            exchangeCodeForSession: supabaseExchangeRecoveryCode,
            parsedLink: parsedFromUrl,
            setSession: supabaseSetRecoverySession,
            url: activeIncomingUrl,
          });
          if (cancelled) return;

          if (result.status === "established") {
            setRecoveryNotice(null);
            setRecoveryState("ready");
            return;
          }
          if (result.status === "network_error") {
            handledUrlRef.current = null;
            setRecoveryNotice(result.message);
            setRecoveryState("network_error");
            return;
          }
          if (result.status === "expired_or_invalid") {
            setRecoveryNotice(result.message);
            setRecoveryState("expired");
            return;
          }
        }
      }

      if (parsedRouteParams.kind === "error") {
        if (!cancelled) {
          setRecoveryNotice(parsedRouteParams.message);
          setRecoveryState("expired");
        }
        return;
      }

      if (parsedRouteParams.kind !== "none") {
        if (UI_PREVIEW_ENABLED) {
          if (!cancelled) {
            setRecoveryNotice(null);
            setRecoveryState("ready");
          }
          return;
        }

        if (!cancelled) {
          setRecoveryState("checking");
          setRecoveryNotice(null);
        }

        const paramResult = await establishRecoverySessionFromUrl({
          exchangeCodeForSession: supabaseExchangeRecoveryCode,
          parsedLink: parsedRouteParams,
          setSession: supabaseSetRecoverySession,
        });
        if (cancelled) return;

        if (paramResult.status === "established") {
          setRecoveryNotice(null);
          setRecoveryState("ready");
          return;
        }
        if (paramResult.status === "network_error") {
          setRecoveryNotice(paramResult.message);
          setRecoveryState("network_error");
          return;
        }
        if (paramResult.status === "expired_or_invalid") {
          setRecoveryNotice(paramResult.message);
          setRecoveryState("expired");
          return;
        }
      }

      if (UI_PREVIEW_ENABLED) {
        if (!cancelled) {
          setRecoveryNotice(null);
          setRecoveryState("ready");
        }
        return;
      }

      try {
        const session = await supabaseGetSession();
        if (cancelled) return;
        if (session) {
          setRecoveryNotice(null);
          setRecoveryState("ready");
        } else {
          setRecoveryNotice(
            "Open the password reset link from your email on this device, or request a new link below.",
          );
          setRecoveryState("missing_session");
        }
      } catch {
        if (cancelled) return;
        setRecoveryNotice(
          "Could not verify your reset session. Check your connection and try again.",
        );
        setRecoveryState("network_error");
      }
    };

    void verifyRecoveryAccess();

    return () => {
      cancelled = true;
    };
  }, [activeIncomingUrl, activeUrlResolved, parsedRouteParams, retryNonce]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(ROUTES.AUTH as never);
  };

  const goToForgotPassword = useCallback(() => {
    const reason =
      recoveryState === "expired" ? "expired" : "missing_session";
    router.replace({
      params: prefilledEmail
        ? { email: prefilledEmail, reason }
        : { reason },
      pathname: ROUTES.FORGOT_PASSWORD,
    } as never);
  }, [prefilledEmail, recoveryState]);

  const submit = async () => {
    Keyboard.dismiss();
    setSubmitError(null);
    const nextErrors: PasswordFieldErrors = {};

    if (!password) {
      nextErrors.password = "Password is required.";
    } else if (!isStrongPassword(password)) {
      nextErrors.password = "Use at least 8 characters.";
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = "Confirm your new password.";
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = "Passwords do not match.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError("Check the highlighted password fields before continuing.");
      return;
    }

    setFieldErrors({});
    try {
      setIsSubmitting(true);
      await updatePassword(password);
      setRecoveryState("success");
    } catch (err) {
      if (isExpiredOrInvalidRecoveryError(err)) {
        setRecoveryNotice(
          "Your password reset link has expired or is no longer active. Request a new reset link.",
        );
        setRecoveryState("expired");
        return;
      }
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Could not update your password. Request a new reset email and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const returnToSignIn = async () => {
    if (isSigningOut) return;
    try {
      setIsSigningOut(true);
      setSubmitError(null);
      await signOut();
      router.replace(ROUTES.AUTH as never);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Could not complete sign out. Try again.",
      );
    } finally {
      setIsSigningOut(false);
    }
  };

  const shellTitle =
    recoveryState === "success"
      ? "Password updated."
      : recoveryState === "expired"
        ? "Reset link expired."
        : recoveryState === "missing_session"
          ? "Reset link required."
          : recoveryState === "network_error"
            ? "Could not verify link."
            : "Choose a new password.";

  const shellDescription =
    recoveryState === "expired" || recoveryState === "missing_session"
      ? "Password recovery links are short-lived and single-use."
      : "Choose a new password for your account.";

  return (
    <AuthShell
      description={shellDescription}
      eyebrow="NEW PASSWORD"
      onBack={recoveryState === "success" ? undefined : handleBack}
      title={shellTitle}>
      {recoveryState === "checking" ? (
        <View style={styles.checkingPanel}>
          <ActivityIndicator
            accessibilityLabel="Verifying reset link"
            color={palette.textMuted}
            size="large"
          />
          <Text style={styles.checkingCopy}>
            Verifying your password reset link…
          </Text>
        </View>
      ) : recoveryState === "expired" || recoveryState === "missing_session" ? (
        <>
          <View accessibilityRole="alert" style={styles.expiredPanel}>
            <View style={styles.errorSignal} />
            <MaterialCommunityIcons
              color={palette.expense}
              name="link-off"
              size={24}
            />
            <Text style={styles.expiredTitle}>
              {recoveryState === "expired"
                ? "Link expired or already used"
                : "No active recovery session"}
            </Text>
            <Text style={styles.expiredCopy}>
              {recoveryNotice ??
                "This password reset link is invalid or has expired. Request a fresh link to continue."}
            </Text>
          </View>
          <ActionButton
            label="Request a new reset link"
            onPress={goToForgotPassword}
          />
          <ActionButton
            label="Return to sign in"
            onPress={() => router.replace(ROUTES.AUTH as never)}
            tone="quiet"
          />
        </>
      ) : recoveryState === "network_error" ? (
        <>
          <View accessibilityRole="alert" style={styles.expiredPanel}>
            <View style={styles.errorSignal} />
            <MaterialCommunityIcons
              color={palette.expense}
              name="wifi-off"
              size={24}
            />
            <Text style={styles.expiredTitle}>Connection interrupted</Text>
            <Text style={styles.expiredCopy}>
              {recoveryNotice ??
                "Check your internet connection and retry verifying your reset link."}
            </Text>
          </View>
          <ActionButton
            label="Try again"
            onPress={() => {
              handledUrlRef.current = null;
              setRetryNonce((value) => value + 1);
            }}
          />
          <ActionButton
            label="Request a new reset link"
            onPress={goToForgotPassword}
            tone="quiet"
          />
        </>
      ) : recoveryState === "success" ? (
        <>
          <View style={styles.successPanel}>
            <View style={styles.successThread} />
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="shield-check-outline"
              size={24}
            />
            <Text style={styles.successTitle}>Credential replaced</Text>
            <Text style={styles.successCopy}>
              The password is updated. Sign in again to start a clean session on
              this device.
            </Text>
          </View>
          {submitError ? (
            <View accessibilityRole="alert" style={styles.errorPanel}>
              <View style={styles.errorSignal} />
              <MaterialCommunityIcons
                color={palette.expense}
                name="alert-circle-outline"
                size={17}
              />
              <Text style={styles.errorText}>{submitError}</Text>
            </View>
          ) : null}
          <ActionButton
            label="Return to sign in"
            loading={isSigningOut}
            onPress={() => void returnToSignIn()}
          />
        </>
      ) : (
        <>
          <FinanceField
            autoCapitalize="none"
            autoCorrect={false}
            error={fieldErrors.password}
            label="New password"
            onChangeText={(value) => {
              setPassword(value);
              setFieldErrors((current) => ({ ...current, password: undefined }));
              setSubmitError(null);
            }}
            onSubmitEditing={() => confirmPasswordRef.current?.focus()}
            placeholder="At least 8 characters"
            returnKeyType="next"
            secureTextEntry={!passwordVisible}
            textContentType="newPassword"
            trailing={
              <VisibilityButton
                onPress={() => setPasswordVisible((current) => !current)}
                visible={passwordVisible}
              />
            }
            value={password}
          />
          <FinanceField
            autoCapitalize="none"
            autoCorrect={false}
            error={fieldErrors.confirmPassword}
            inputRef={confirmPasswordRef}
            label="Confirm new password"
            onChangeText={(value) => {
              setConfirmPassword(value);
              setFieldErrors((current) => ({
                ...current,
                confirmPassword: undefined,
              }));
              setSubmitError(null);
            }}
            onSubmitEditing={() => void submit()}
            placeholder="Repeat the password"
            returnKeyType="done"
            secureTextEntry={!confirmVisible}
            textContentType="newPassword"
            trailing={
              <VisibilityButton
                onPress={() => setConfirmVisible((current) => !current)}
                visible={confirmVisible}
              />
            }
            value={confirmPassword}
          />
          {submitError ? (
            <View accessibilityRole="alert" style={styles.errorPanel}>
              <View style={styles.errorSignal} />
              <MaterialCommunityIcons
                color={palette.expense}
                name="alert-circle-outline"
                size={17}
              />
              <Text style={styles.errorText}>{submitError}</Text>
            </View>
          ) : null}
          <ActionButton
            label="Update password"
            loading={isSubmitting}
            onPress={() => void submit()}
          />
          <Text style={styles.hint}>
            Use a password you do not use anywhere else. At least 8
            characters.
          </Text>
        </>
      )}
    </AuthShell>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    checkingPanel: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.tint, 0.025),
      borderColor: palette.line,
      borderRadius: 18,
      borderWidth: 1,
      gap: 14,
      padding: 28,
    },
    checkingCopy: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(14),
      textAlign: "center",
    },
    expiredPanel: {
      backgroundColor: withAlpha(palette.expense, 0.05),
      borderColor: withAlpha(palette.expense, 0.28),
      borderRadius: 18,
      borderWidth: 1,
      gap: 12,
      padding: 20,
      position: "relative",
    },
    expiredTitle: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(21),
    },
    expiredCopy: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(14),
      lineHeight: lh(14, 21),
    },
    errorPanel: {
      alignItems: "center",
      backgroundColor: withAlpha(palette.expense, 0.05),
      borderColor: withAlpha(palette.expense, 0.28),
      borderRadius: 14,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      minHeight: 52,
      padding: 13,
      position: "relative",
    },
    errorSignal: {
      backgroundColor: palette.expense,
      bottom: 12,
      left: 0,
      position: "absolute",
      top: 12,
      width: 1,
    },
    errorText: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(14),
      lineHeight: lh(14, 20),
    },
    successPanel: {
      backgroundColor: withAlpha(palette.tint, 0.025),
      borderColor: palette.line,
      borderRadius: 18,
      borderWidth: 1,
      gap: 12,
      padding: 20,
      position: "relative",
    },
    successThread: {
      backgroundColor: palette.signalMoss,
      bottom: 18,
      left: 0,
      position: "absolute",
      top: 18,
      width: 1,
    },
    successTitle: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(22),
    },
    successCopy: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(14),
      lineHeight: lh(14, 21),
    },
    hint: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 18),
      textAlign: "center",
    },
  });
