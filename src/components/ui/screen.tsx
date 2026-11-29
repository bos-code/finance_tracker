import { useTheme } from "@/theme/theme-context";
import type { PropsWithChildren } from "react";
import { StyleSheet, type StyleProp, type ViewStyle, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type ScreenProps = PropsWithChildren<{
  backgroundColor?: string;
  className?: string;
  includeBottomInset?: boolean;
  style?: StyleProp<ViewStyle>;
}>;

export function Screen({
  backgroundColor,
  children,
  className,
  includeBottomInset = false,
  style,
}: ScreenProps) {
  const { palette } = useTheme();
  return (
    <SafeAreaView
      style={[
        styles.fill,
        { backgroundColor: backgroundColor ?? palette.canvas },
      ]}
      edges={
        includeBottomInset
          ? ["top", "bottom", "left", "right"]
          : ["top", "left", "right"]
      }>
      <View className={className} style={[styles.fill, style]}>
        {children}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
