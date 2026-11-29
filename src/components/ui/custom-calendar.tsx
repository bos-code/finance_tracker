import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { withAlpha } from "@/theme/colors";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

interface CustomCalendarProps {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  onClose: () => void;
}

type CalendarDay = {
  date: Date;
  day: number;
  isCurrentMonth: boolean;
};

const DAYS_OF_WEEK = ["S", "M", "T", "W", "T", "F", "S"];

function DayButton({
  date,
  day,
  isCurrentMonth,
  isSelected,
  onPress,
}: {
  date: Date;
  day: number;
  isCurrentMonth: boolean;
  isSelected: boolean;
  onPress: () => void;
}) {
  const styles = useStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const fullDateLabel = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <Pressable
      accessibilityLabel={`${fullDateLabel}${isSelected ? ", selected" : ""}`}
      accessibilityRole="button"
      accessibilityState={{ disabled: !isCurrentMonth, selected: isSelected }}
      disabled={!isCurrentMonth}
      onPress={() => {
        if (Platform.OS === "ios") void Haptics.selectionAsync();
        onPress();
      }}
      onPressIn={() => {
        if (!reduceMotion) {
          scale.value = withSpring(0.9, { damping: 16, stiffness: 260 });
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) {
          scale.value = withSpring(1, { damping: 16, stiffness: 260 });
        } else {
          scale.value = 1;
        }
      }}
      style={styles.dayPressable}>
      <Animated.View
        style={[
          styles.day,
          !isCurrentMonth ? styles.dayOutside : null,
          isSelected ? styles.daySelected : null,
          animatedStyle,
        ]}>
        {isSelected ? <View style={styles.selectedThread} /> : null}
        <Text
          maxFontSizeMultiplier={1.35}
          style={[
            styles.dayText,
            !isCurrentMonth ? styles.dayTextOutside : null,
            isSelected ? styles.dayTextSelected : null,
          ]}>
          {day}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

export function CustomCalendar({
  selectedDate,
  onSelectDate,
  onClose,
}: CustomCalendarProps) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [currentMonth, setCurrentMonth] = useState(
    new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1),
  );

  useEffect(() => {
    return () => {
      if (closeTimeoutRef.current !== null) {
        clearTimeout(closeTimeoutRef.current);
      }
    };
  }, []);

  const changeMonth = (offset: number) => {
    if (Platform.OS === "ios") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setCurrentMonth(
      (value) =>
        new Date(value.getFullYear(), value.getMonth() + offset, 1),
    );
  };

  const calendarDays = useMemo<CalendarDay[]>(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDayOfMonth = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPreviousMonth = new Date(year, month, 0).getDate();
    const days: CalendarDay[] = [];

    for (let index = 0; index < firstDayOfMonth; index += 1) {
      const day = daysInPreviousMonth - firstDayOfMonth + index + 1;
      days.push({
        date: new Date(year, month - 1, day),
        day,
        isCurrentMonth: false,
      });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      days.push({
        date: new Date(year, month, day),
        day,
        isCurrentMonth: true,
      });
    }

    const trailingDays = 42 - days.length;
    for (let day = 1; day <= trailingDays; day += 1) {
      days.push({
        date: new Date(year, month + 1, day),
        day,
        isCurrentMonth: false,
      });
    }

    return days;
  }, [currentMonth]);

  const monthName = currentMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });

  return (
    <View style={styles.container}>
      <View style={styles.topline}>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>TRANSACTION DATE</Text>
          <Text style={styles.title}>{monthName}</Text>
        </View>
        <View style={styles.navigation}>
          <Pressable
            accessibilityLabel="Previous month"
            accessibilityRole="button"
            onPress={() => changeMonth(-1)}
            style={({ pressed }) => [
              styles.navigationButton,
              { opacity: pressed ? 0.55 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="chevron-left"
              size={20}
            />
          </Pressable>
          <Pressable
            accessibilityLabel="Next month"
            accessibilityRole="button"
            onPress={() => changeMonth(1)}
            style={({ pressed }) => [
              styles.navigationButton,
              { opacity: pressed ? 0.55 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="chevron-right"
              size={20}
            />
          </Pressable>
          <Pressable
            accessibilityLabel="Close calendar"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [
              styles.navigationButton,
              { opacity: pressed ? 0.55 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="close"
              size={20}
            />
          </Pressable>
        </View>
      </View>

      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.weekdays}>
        {DAYS_OF_WEEK.map((day, index) => (
          <Text
            accessibilityElementsHidden
            importantForAccessibility="no"
            key={`${day}-${index}`}
            style={styles.weekday}>
            {day}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {calendarDays.map((item, index) => {
          const isSelected =
            item.isCurrentMonth &&
            item.day === selectedDate.getDate() &&
            currentMonth.getMonth() === selectedDate.getMonth() &&
            currentMonth.getFullYear() === selectedDate.getFullYear();

          return (
            <View key={`${item.day}-${index}`} style={styles.cell}>
              <DayButton
                date={item.date}
                day={item.day}
                isCurrentMonth={item.isCurrentMonth}
                isSelected={isSelected}
                onPress={() => {
                  onSelectDate(item.date);
                  if (closeTimeoutRef.current !== null) {
                    clearTimeout(closeTimeoutRef.current);
                  }
                  closeTimeoutRef.current = setTimeout(onClose, 180);
                }}
              />
            </View>
          );
        })}
      </View>

      <View style={styles.legend}>
        <View style={styles.legendThread} />
        <Text style={styles.legendText}>
          Dates are recorded in your device time zone.
        </Text>
      </View>
    </View>
  );
}

const createStyles = ({ palette, fonts, fs }: AppTheme) =>
  StyleSheet.create({
  container: {
    backgroundColor: palette.surface,
    borderColor: palette.lineStrong,
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.28,
    shadowRadius: 30,
    elevation: 18,
  },
  topline: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingBottom: 16,
  },
  titleBlock: {
    flex: 1,
    flexShrink: 1,
    paddingRight: 8,
  },
  eyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  title: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(21),
  },
  navigation: { flexDirection: "row", gap: 6 },
  navigationButton: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  weekdays: {
    flexDirection: "row",
    marginBottom: 5,
    marginTop: 14,
  },
  weekday: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    textAlign: "center",
    width: "14.2857%",
  },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { alignItems: "center", width: "14.2857%" },
  dayPressable: { alignItems: "center", paddingVertical: 2, width: "100%" },
  day: {
    alignItems: "center",
    borderColor: "transparent",
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    maxWidth: 46,
    minHeight: 44,
    paddingHorizontal: 2,
    position: "relative",
    width: "92%",
  },
  dayOutside: { opacity: 0.26 },
  daySelected: {
    backgroundColor: palette.action,
    borderColor: palette.action,
  },
  selectedThread: {
    backgroundColor: withAlpha(palette.onAction, 0.72),
    bottom: 2,
    height: 2,
    left: 8,
    position: "absolute",
    right: 8,
  },
  dayText: {
    color: palette.textMuted,
    fontFamily: fonts.bodyMedium,
    fontSize: fs(12),
    fontVariant: ["tabular-nums"],
  },
  dayTextOutside: { color: palette.textQuiet },
  dayTextSelected: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
  },
  legend: {
    alignItems: "center",
    borderTopColor: palette.line,
    borderTopWidth: 1,
    flexDirection: "row",
    marginTop: 12,
    paddingTop: 12,
  },
  legendThread: {
    backgroundColor: palette.signalCyan,
    height: 1,
    marginRight: 9,
    width: 18,
  },
  legendText: {
    color: withAlpha(palette.text, 0.38),
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(8),
  },
});
