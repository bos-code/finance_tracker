import { AuthShell } from "@/components/auth/auth-shell";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import {
  establishRecoverySessionFromUrl,
  isRecoveryUrlConsumed,
  parseRecoveryDeepLink,
} from "@/features/auth/recovery-links";
import { ROUTES } from "@/navigation/route-names";
import {
  supabaseExchangeRecoveryCode,
  supabaseResetPassword,
  supabaseSetRecoverySession,
} from "@/services/supabase/auth-service";
import { withAlpha } from "@/theme/colors";
import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { isValidEmail } from "@/utils/validators";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";

export function ForgotPasswordScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const params = useLocalSearchParams<{ email?: string; reason?: string }>();
  const initialEmail =
    typeof params.email === "string" ? params.email.trim() : "";

  const [emailInput, setEmailInput] = useState(initialEmail);
  const [hasEditedEmail, setHasEditedEmail] = useState(false);
  const email = hasEditedEmail ? emailInput : emailInput || initialEmail;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [recoveryBanner, setRecoveryBanner] = useState<string | undefined>(() =>
    params.reason === "expired"
      ? "Your previous reset link expired or was already used. Send a fresh link below."
      : params.reason === "missing_session"
        ? "Open the reset link from your inbox or request a fresh one below."
        : undefined,
  );
  const [isSuccess, setIsSuccess] = useState(false);
  const handledUrlRef = useRef<string | null>(null);

  const handleIncomingUrl = useCallback(async (url: string | null) => {
    if (!url || handledUrlRef.current === url) return;
    const parsed = parseRecoveryDeepLink(url);
    if (parsed.kind === "none") return;

    handledUrlRef.current = url;

    if (parsed.kind === "error") {
      setIsSuccess(false);
      setRecoveryBanner(parsed.message);
      setError(undefined);
      return;
    }

    if (isRecoveryUrlConsumed(url)) return;

    if (UI_PREVIEW_ENABLED) {
      router.replace(ROUTES.UPDATE_PASSWORD as never);
      return;
    }

    const result = await establishRecoverySessionFromUrl({
      exchangeCodeForSession: supabaseExchangeRecoveryCode,
      parsedLink: parsed,
      setSession: supabaseSetRecoverySession,
      url,
    });

    if (result.status === "established") {
      router.replace(ROUTES.UPDATE_PASSWORD as never);
      return;
    }

    if (result.status === "expired_or_invalid") {
      setIsSuccess(false);
      setRecoveryBanner(result.message);
      return;
    }

    if (result.status === "network_error") {
      handledUrlRef.current = null;
      setIsSuccess(false);
      setError(result.message);
    }
  }, []);

  useEffect(() => {
    let active = true;

    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (!active) return;
        void handleIncomingUrl(initialUrl);
      })
      .catch(() => undefined);

    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (!active) return;
      void handleIncomingUrl(url);
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [handleIncomingUrl]);

  const submit = async () => {
    Keyboard.dismiss();
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setError("Email is required.");
      return;
    }
    if (!isValidEmail(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }

    try {
      setIsSubmitting(true);
      setError(undefined);
      setRecoveryBanner(undefined);
      if (!UI_PREVIEW_ENABLED) {
        const resetUrl = Linking.createURL(ROUTES.UPDATE_PASSWORD);
        await supabaseResetPassword(normalizedEmail, resetUrl);
      }
      setIsSuccess(true);
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "The recovery service is unavailable. Try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(ROUTES.AUTH as never);
  };

  return (
    <AuthShell
      description="Enter your email and we will send you a link to choose a new password."
      eyebrow="RESET PASSWORD"
      onBack={handleBack}
      title="Forgot password?">
      {isSuccess ? (
        <>
          <View style={styles.successPanel}>
            <View style={styles.successThread} />
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="email-fast-outline"
              size={23}
            />
            <Text style={styles.successTitle}>Check your inbox</Text>
            <Text style={styles.successCopy}>
              If an account exists for {email.trim()}, a reset link is on its
              way. It expires after a while, so open it on this device soon.
            </Text>
          </View>
          <ActionButton
            label="Return to sign in"
            onPress={() => router.replace(ROUTES.AUTH as never)}
          />
          <ActionButton
            label="Send another link"
            onPress={() => {
              setError(undefined);
              setRecoveryBanner(undefined);
              setIsSuccess(false);
            }}
            tone="quiet"
          />
        </>
      ) : (
        <>
          {recoveryBanner ? (
            <View accessibilityRole="alert" style={styles.bannerPanel}>
              <View style={styles.bannerSignal} />
              <MaterialCommunityIcons
                color={palette.expense}
                name="link-off"
                size={18}
              />
              <Text style={styles.bannerText}>{recoveryBanner}</Text>
            </View>
          ) : null}
          <FinanceField
            autoCapitalize="none"
            autoCorrect={false}
            error={error}
            keyboardType="email-address"
            label="Email address"
            onChangeText={(value) => {
              setHasEditedEmail(true);
              setEmailInput(value);
              setError(undefined);
            }}
            onSubmitEditing={() => void submit()}
            placeholder="you@example.com"
            returnKeyType="done"
            textContentType="emailAddress"
            value={email}
          />
          <ActionButton
            label="Send reset link"
            loading={isSubmitting}
            onPress={() => void submit()}
          />
          <Text style={styles.boundaryCopy}>
            For your privacy, this screen looks the same whether or not the
            address has an account.
          </Text>
        </>
      )}
    </AuthShell>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    bannerPanel: {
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
    bannerSignal: {
      backgroundColor: palette.expense,
      bottom: 12,
      left: 0,
      position: "absolute",
      top: 12,
      width: 1,
    },
    bannerText: {
      color: palette.text,
      flex: 1,
      fontFamily: fonts.body,
      fontSize: fs(13),
      lineHeight: lh(13, 19),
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
    boundaryCopy: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(12),
      lineHeight: lh(12, 18),
      textAlign: "center",
    },
  });
