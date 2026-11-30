import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { withAlpha } from "@/theme/colors";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useEffect, useState, type ReactNode } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export function FinanceSheet({
  children,
  description,
  onClose,
  scroll = true,
  title,
  visible,
}: {
  children: ReactNode;
  description?: string;
  onClose: () => void;
  scroll?: boolean;
  title: string;
  visible: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const activeKeyboardHeight = visible ? keyboardHeight : 0;

  useEffect(() => {
    if (!visible) return;

    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSubscription = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSubscription = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [visible]);

  const content = scroll ? (
    <ScrollView
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  ) : (
    <View style={styles.scrollContent}>{children}</View>
  );

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}>
      <View
        style={[
          styles.modal,
          Platform.OS === "android" && activeKeyboardHeight > 0
            ? { paddingBottom: activeKeyboardHeight }
            : null,
        ]}>
        <Pressable
          accessibilityLabel="Close sheet"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.scrim}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          pointerEvents="box-none">
          <View
            style={[
              styles.sheet,
              {
                // A real pixel cap: a percentage does nothing here because the
                // parent has no fixed height, which let tall sheets run off screen.
                maxHeight: Math.max(
                  240,
                  Math.round(windowHeight * 0.92) - activeKeyboardHeight,
                ),
                paddingBottom:
                  activeKeyboardHeight > 0 ? 12 : Math.max(insets.bottom, 18),
              },
            ]}>
            <View style={styles.header}>
              <View style={styles.headerCopy}>
                <Text style={styles.title}>{title}</Text>
                {description ? (
                  <Text style={styles.description}>{description}</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityLabel="Close"
                accessibilityRole="button"
                onPress={onClose}
                style={({ pressed }) => [
                  styles.close,
                  { opacity: pressed ? 0.56 : 1 },
                ]}>
                <MaterialCommunityIcons
                  color={palette.textMuted}
                  name="close"
                  size={21}
                />
              </Pressable>
            </View>
            {content}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
    modal: { flex: 1, justifyContent: "flex-end" },
    scrim: {
      ...StyleSheet.absoluteFill,
      backgroundColor: withAlpha(palette.black, 0.76),
    },
    sheet: {
      backgroundColor: palette.surface,
      borderColor: palette.lineStrong,
      borderCurve: "continuous",
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderWidth: 1,
      overflow: "hidden",
    },
    header: {
      alignItems: "flex-start",
      borderBottomColor: palette.line,
      borderBottomWidth: 1,
      flexDirection: "row",
      padding: 20,
    },
    headerCopy: { flex: 1, gap: 5, minWidth: 0, paddingRight: 12 },
    title: {
      color: palette.text,
      fontFamily: fonts.display,
      fontSize: fs(24),
      lineHeight: lh(24, 30),
    },
    description: {
      color: palette.textMuted,
      fontFamily: fonts.body,
      fontSize: fs(13),
      lineHeight: lh(13, 19),
    },
    close: {
      alignItems: "center",
      borderRadius: 24,
      justifyContent: "center",
      marginRight: -8,
      marginTop: -6,
      minHeight: 48,
      minWidth: 48,
    },
    scrollContent: { gap: 20, padding: 20, paddingBottom: 8 },
  });
