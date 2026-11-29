import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { ROUTES } from "@/navigation/route-names";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { SafeAreaView } from "react-native-safe-area-context";

export function AuthShell({
  children,
  description,
  eyebrow,
  onBack,
  title,
}: {
  children: ReactNode;
  description: string;
  eyebrow: string;
  onBack?: () => void;
  title: string;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);

  const handleBack = () => {
    if (!onBack) return;
    if (router.canGoBack()) {
      onBack();
      return;
    }
    router.replace(ROUTES.AUTH as never);
  };

  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
      <SignalThreads intensity="visible" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.fill}>
        <ScrollView
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          contentContainerStyle={styles.scrollContent}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <MaterialCommunityIcons
                color={palette.text}
                name="finance"
                size={19}
              />
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>FINANCE TRACKER</Text>
              <Text style={styles.brandSystem}>Personal money tracker</Text>
            </View>
            {onBack ? (
              <Pressable
                accessibilityLabel="Go back"
                accessibilityRole="button"
                onPress={handleBack}
                style={({ pressed }) => [
                  styles.backButton,
                  { opacity: pressed ? 0.56 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.textMuted}
                  name="arrow-left"
                  size={18}
                />
              </Pressable>
            ) : null}
          </View>

          <View style={styles.heading}>
            <View style={styles.eyebrowRow}>
              <View style={styles.headingThread} />
              <Text style={styles.eyebrow}>{eyebrow}</Text>
            </View>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.description}>{description}</Text>
          </View>

          <View style={styles.form}>{children}</View>
          <Text style={styles.footer}>
            Your records are private to your account.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  safeArea: { backgroundColor: palette.canvas, flex: 1 },
  fill: { flex: 1 },
  scrollContent: {
    alignSelf: "center",
    flexGrow: 1,
    maxWidth: 560,
    paddingBottom: 32,
    paddingHorizontal: 20,
    width: "100%",
  },
  brandRow: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 68,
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
    fontSize: fs(12),
    letterSpacing: 0.8,
  },
  brandSystem: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
  },
  backButton: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  heading: { gap: 10, paddingBottom: 22, paddingTop: 22 },
  eyebrowRow: { alignItems: "center", flexDirection: "row", gap: 10 },
  headingThread: { backgroundColor: palette.signalViolet, height: 1, width: 34 },
  eyebrow: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(11),
    letterSpacing: 0.85,
  },
  title: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(34),
    letterSpacing: -0.5,
    lineHeight: lh(34, 40),
  },
  description: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(15),
    lineHeight: lh(15, 22),
    maxWidth: 450,
  },
  form: { gap: 18 },
  footer: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(13),
    marginTop: "auto",
    paddingTop: 28,
    textAlign: "center",
  },
});
