import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { AuthShell } from "@/components/auth/auth-shell";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { useAuth } from "@/hooks/use-auth";
import { ROUTES } from "@/navigation/route-names";
import { withAlpha } from "@/theme/colors";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import { type ComponentRef, useRef, useState } from "react";
import {
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";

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

export function UpdatePasswordScreen() {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const { signOut, updatePassword } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const confirmPasswordRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(ROUTES.AUTH as never);
  };

  const submit = async () => {
    Keyboard.dismiss();
    setSubmitError(null);
    const nextErrors: PasswordFieldErrors = {};

    if (!password) {
      nextErrors.password = "Password is required.";
    } else if (password.length < 8) {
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
      setIsSuccess(true);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "The link may have expired. Request a new reset email.",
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

  return (
    <AuthShell
      description="Choose a new password for your account."
      eyebrow="NEW PASSWORD"
      onBack={isSuccess ? undefined : handleBack}
      title={isSuccess ? "Password updated." : "Choose a new password."}>
      {isSuccess ? (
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
