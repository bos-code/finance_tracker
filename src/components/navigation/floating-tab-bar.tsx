import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { Tabs } from "expo-router";
import * as Haptics from "expo-haptics";
import { type ComponentProps, useEffect, useState } from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "@/components/ui/pressable";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type TabMeta = {
  icon: string;
  activeIcon: string;
  fallbackLabel: string;
};

const TAB_META: Record<string, TabMeta> = {
  "home/index": {
    icon: "home-variant-outline",
    activeIcon: "home-variant",
    fallbackLabel: "Home",
  },
  "calender/index": {
    icon: "book-open-page-variant-outline",
    activeIcon: "book-open-page-variant",
    fallbackLabel: "Ledger",
  },
  "goals/index": {
    icon: "target",
    activeIcon: "bullseye-arrow",
    fallbackLabel: "Goals",
  },
  "chartpie/index": {
    icon: "chart-timeline-variant-shimmer",
    activeIcon: "chart-timeline-variant",
    fallbackLabel: "Insights",
  },
  "user/index": {
    icon: "account-outline",
    activeIcon: "account",
    fallbackLabel: "Profile",
  },
};

export const TAB_BAR_CLEARANCE = 108;

export function getTabBarClearance(bottomInset: number) {
  return TAB_BAR_CLEARANCE + bottomInset;
}

const ROW_PADDING_H = 4;
const ITEM_PADDING_TOP = 10;
const ICON_SLOT_HEIGHT = 34;
const PILL_WIDTH = 52;
const PILL_HEIGHT = 34;

function resolveLabel(routeName: string, title?: string) {
  if (title?.trim()) return title;
  return TAB_META[routeName]?.fallbackLabel ?? routeName.replace("/index", "");
}

function TabBarItem({
  focused,
  label,
  icon,
  activeIcon,
  onLongPress,
  onPress,
}: {
  focused: boolean;
  label: string;
  icon: string;
  activeIcon: string;
  onLongPress: () => void;
  onPress: () => void;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: focused }}
      hitSlop={6}
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tabButton,
        { opacity: pressed ? 0.68 : 1 },
      ]}>
      <View style={styles.itemInner}>
        <View style={styles.iconSlot}>
          <MaterialCommunityIcons
            color={focused ? palette.onAction : palette.textQuiet}
            name={(focused ? activeIcon : icon) as never}
            size={21}
          />
        </View>
        <Text
          maxFontSizeMultiplier={1.25}
          numberOfLines={1}
          style={[
            styles.label,
            focused ? styles.labelFocused : styles.labelUnfocused,
          ]}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

type FloatingTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>["tabBar"]>
>[0];

export function FloatingTabBar({
  descriptors,
  emitter,
  insets: propInsets,
  navigateToTab,
  state,
}: FloatingTabBarProps) {
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [layoutWidth, setLayoutWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const position = useSharedValue(state.index);
  const slotWidth = useSharedValue(0);
  const hasLayout = useSharedValue(0);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const showSub = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    const innerWidth = Math.max(0, layoutWidth - ROW_PADDING_H * 2);
    const nextSlotWidth =
      state.routes.length > 0 ? innerWidth / state.routes.length : 0;
    slotWidth.set(nextSlotWidth);
    hasLayout.set(nextSlotWidth > 0 ? 1 : 0);
  }, [hasLayout, layoutWidth, slotWidth, state.routes.length]);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(position);
      position.set(withTiming(state.index, { duration: 0 }));
      return;
    }

    position.set(
      withSpring(state.index, {
        damping: 36,
        stiffness: 460,
        mass: 1,
      }),
    );
  }, [position, reduceMotion, state.index]);

  const orbitStyle = useAnimatedStyle(() => ({
    opacity: hasLayout.value,
    transform: [
      {
        translateX:
          position.value * slotWidth.value + (slotWidth.value - PILL_WIDTH) / 2,
      },
    ],
  }));

  if (Platform.OS === "android" && keyboardVisible) {
    return null;
  }

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { paddingBottom: Math.max(insets.bottom, 10) },
      ]}>
      <View style={styles.shell}>
        <View
          onLayout={(event) => {
            const nextWidth = event.nativeEvent.layout.width;
            setLayoutWidth(nextWidth);
            const innerWidth = Math.max(0, nextWidth - ROW_PADDING_H * 2);
            const nextSlotWidth =
              state.routes.length > 0 ? innerWidth / state.routes.length : 0;
            slotWidth.set(nextSlotWidth);
            hasLayout.set(nextSlotWidth > 0 ? 1 : 0);
          }}
          style={styles.row}>
          <Animated.View style={[styles.activeOrbit, orbitStyle]} />

          {state.routes.map((route, index) => {
            const { options } = descriptors[route.key];
            const meta = TAB_META[route.name];
            const focused = state.index === index;
            const label = resolveLabel(
              route.name,
              typeof options.title === "string" ? options.title : undefined,
            );

            const onPress = () => {
              const event = emitter.emit({
                canPreventDefault: true,
                target: route.key,
                type: "tabPress",
              });

              if (focused || event.defaultPrevented) return;

              void Haptics.selectionAsync();
              navigateToTab(route.key);
            };

            const onLongPress = () => {
              emitter.emit({
                target: route.key,
                type: "tabLongPress",
              });
            };

            return (
              <TabBarItem
                activeIcon={meta?.activeIcon ?? "checkbox-marked-circle"}
                focused={focused}
                icon={meta?.icon ?? "checkbox-blank-circle-outline"}
                key={route.key}
                label={label}
                onLongPress={onLongPress}
                onPress={onPress}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
  wrapper: {
    // A solid strip behind the bar, so nothing scrolls into view in the gap
    // beneath it.
    backgroundColor: palette.canvas,
    bottom: 0,
    left: 0,
    paddingHorizontal: 12,
    position: "absolute",
    right: 0,
  },
  shell: {
    backgroundColor: palette.navigation,
    borderColor: palette.line,
    borderCurve: "continuous",
    borderRadius: 24,
    borderWidth: 1,
    overflow: "hidden",
  },
  row: {
    alignItems: "stretch",
    flexDirection: "row",
    paddingHorizontal: ROW_PADDING_H,
    position: "relative",
  },
  activeOrbit: {
    backgroundColor: palette.action,
    borderCurve: "continuous",
    borderRadius: PILL_HEIGHT / 2,
    height: PILL_HEIGHT,
    left: ROW_PADDING_H,
    position: "absolute",
    top: ITEM_PADDING_TOP + (ICON_SLOT_HEIGHT - PILL_HEIGHT) / 2,
    width: PILL_WIDTH,
  },
  tabButton: {
    flex: 1,
    minWidth: 52,
    zIndex: 1,
  },
  itemInner: {
    alignItems: "center",
    gap: 6,
    paddingBottom: 10,
    paddingHorizontal: 2,
    paddingTop: ITEM_PADDING_TOP,
  },
  iconSlot: {
    alignItems: "center",
    height: ICON_SLOT_HEIGHT,
    justifyContent: "center",
    width: "100%",
  },
  label: {
    // Capped so all five labels fit one line even at the largest text size.
    fontSize: Math.min(fs(11), 14),
    letterSpacing: 0.2,
  },
  labelFocused: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
  },
  labelUnfocused: {
    color: palette.textQuiet,
    fontFamily: fonts.bodyMedium,
  },
});
