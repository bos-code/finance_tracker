import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import {
  createCustomCategoryId,
  UNCATEGORIZED_CATEGORY_ID,
  type Category,
} from "@/constants/categories";
import { withAlpha } from "@/theme/colors";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const ICON_OPTIONS = [
  "store",
  "silverware-fork-knife",
  "cart-outline",
  "gas-station",
  "home-outline",
  "lightning-bolt",
  "cellphone",
  "school-outline",
  "credit-card-outline",
  "cash",
  "briefcase-outline",
  "laptop",
  "chart-line",
  "gift-outline",
  "home-city-outline",
  "star-circle-outline",
  "car-outline",
  "airplane",
  "heart-outline",
  "medkit-outline",
  "dumbbell",
  "music-note",
  "book-open-variant",
  "wifi",
  "coffee-outline",
  "bus-outline",
  "train",
  "bicycle",
  "baby-carriage",
  "paw-outline",
  "flower-outline",
  "alien-outline",
  "bank-outline",
  "safe-square-outline",
  "bitcoin",
  "tag-outline",
  "dots-horizontal-circle-outline",
];

const COLOR_OPTIONS = [
  "#f43f5e",
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#eab308",
  "#84cc16",
  "#22c55e",
  "#10b981",
  "#14b8a6",
  "#06b6d4",
  "#0ea5e9",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#a855f7",
  "#ec4899",
  "#64748b",
  "#9a9a95",
];

interface CategoryEditorProps {
  visible: boolean;
  categories: Category[];
  onSave: (updated: Category[]) => void | Promise<void>;
  onClose: () => void;
}

function IconChip({
  color,
  name,
  onPress,
  selected,
}: {
  color: string;
  name: string;
  onPress: () => void;
  selected: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Pressable
      accessibilityLabel={`Use ${name.replaceAll("-", " ")} icon`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        if (Platform.OS === "ios") void Haptics.selectionAsync();
        onPress();
      }}
      onPressIn={() => {
        if (!reduceMotion) {
          scale.set(withSpring(0.9, { damping: 15, stiffness: 250 }));
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) {
          scale.set(withSpring(1, { damping: 15, stiffness: 250 }));
        } else {
          scale.set(1);
        }
      }}>
      <Animated.View
        style={[
          styles.iconChip,
          selected
            ? {
                backgroundColor: withAlpha(color, 0.08),
                borderColor: withAlpha(color, 0.72),
              }
            : null,
          animatedStyle,
        ]}>
        <MaterialCommunityIcons
          color={selected ? color : palette.textQuiet}
          name={name as never}
          size={20}
        />
      </Animated.View>
    </Pressable>
  );
}

function ColorChip({
  color,
  onPress,
  selected,
}: {
  color: string;
  onPress: () => void;
  selected: boolean;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Pressable
      accessibilityLabel={`Use ${color} category signal`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        if (Platform.OS === "ios") void Haptics.selectionAsync();
        onPress();
      }}
      onPressIn={() => {
        if (!reduceMotion) {
          scale.set(withSpring(0.88, { damping: 15, stiffness: 250 }));
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) {
          scale.set(withSpring(1, { damping: 15, stiffness: 250 }));
        } else {
          scale.set(1);
        }
      }}>
      <Animated.View
        style={[
          styles.colorChip,
          selected ? styles.colorChipSelected : null,
          animatedStyle,
        ]}>
        <View style={[styles.colorSignal, { backgroundColor: color }]} />
        {selected ? (
          <MaterialCommunityIcons
            color={palette.text}
            name="check"
            size={13}
          />
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

export function CategoryEditor({
  visible,
  categories,
  onSave,
  onClose,
}: CategoryEditorProps) {
  const { fontScale: themeFontScale, palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const { fontScale: systemFontScale, width } = useWindowDimensions();
  const stackCategoryStatus =
    themeFontScale >= 1.4 || systemFontScale >= 1.4 || width < 360;
  const [modalVisible, setModalVisible] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  const [local, setLocal] = useState<Category[]>(categories);
  const [selectedId, setSelectedId] = useState(categories[0]?.id ?? "");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const translateY = useSharedValue(visible ? 0 : 720);
  const selectedCategory =
    local.find((category) => category.id === selectedId) ?? local[0];

  if (visible && !prevVisible) {
    setPrevVisible(true);
    setModalVisible(true);
    setLocal(categories);
    setSelectedId(categories[0]?.id ?? "");
    setNewCategoryName("");
  } else if (!visible && prevVisible) {
    setPrevVisible(false);
  }

  useEffect(() => {
    if (visible) {
      translateY.set(
        reduceMotion
          ? 0
          : withSpring(0, { damping: 24, stiffness: 220 }),
      );
      return;
    }

    if (reduceMotion) {
      translateY.set(720);
      const timer = setTimeout(() => {
        setModalVisible(false);
      }, 0);
      return () => clearTimeout(timer);
    }

    translateY.set(
      withTiming(720, {
        duration: 240,
        easing: Easing.in(Easing.cubic),
      }),
    );
    const timer = setTimeout(() => {
      setModalVisible(false);
    }, 240);
    return () => clearTimeout(timer);
  }, [reduceMotion, translateY, visible]);

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const patchSelected = (patch: Partial<Category>) => {
    setLocal((current) =>
      current.map((category) =>
        category.id === selectedId ? { ...category, ...patch } : category,
      ),
    );
  };

  const handleAddCategory = () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    const id = createCustomCategoryId(trimmed);
    const created: Category = {
      color: COLOR_OPTIONS[local.length % COLOR_OPTIONS.length],
      icon: "tag-outline",
      id,
      isCustom: true,
      label: trimmed.slice(0, 64),
    };
    setLocal((current) => [...current, created]);
    setSelectedId(id);
    setNewCategoryName("");
  };

  const handleSave = async () => {
    const invalid = local.find((category) => !category.label.trim());
    if (invalid) {
      Alert.alert("Check category names", "Every category needs a label.");
      return;
    }
    if (Platform.OS === "ios") {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    setIsSaving(true);
    try {
      await onSave(
        local.map((cat) => ({
          ...cat,
          label: cat.label.trim(),
        })),
      );
      onClose();
    } catch (error) {
      Alert.alert(
        "Categories not saved",
        error instanceof Error ? error.message : "Could not save categories.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={modalVisible}>
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Close category editor"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <Animated.View style={[styles.sheet, sheetStyle]}>
          <View style={styles.handleWrap}>
            <View style={styles.handle} />
          </View>

          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>CATEGORY SIGNALS</Text>
              <Text style={styles.title}>Edit the ledger key.</Text>
              <Text style={styles.description}>
                Add custom categories or tune labels, icons, and hairline signals across your workspace.
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [
                styles.closeButton,
                { opacity: pressed ? 0.55 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.textMuted}
                name="close"
                size={20}
              />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.scroll}>
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, styles.sectionStandaloneLabel]}>
                ADD CUSTOM CATEGORY
              </Text>
              <View style={styles.addRow}>
                <View style={styles.addFieldWrap}>
                  <FinanceField
                    label="New category label"
                    maxLength={64}
                    onChangeText={setNewCategoryName}
                    placeholder="e.g. Subscriptions, Childcare"
                    value={newCategoryName}
                  />
                </View>
                <ActionButton
                  disabled={!newCategoryName.trim()}
                  icon="plus"
                  label="Add"
                  onPress={handleAddCategory}
                  tone="quiet"
                />
              </View>
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionLabel, styles.sectionStandaloneLabel]}>
                SELECT CATEGORY
              </Text>
              <View style={styles.categoryList}>
                {local.map((category) => {
                  const selected = category.id === selectedId;
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      key={category.id}
                      onPress={() => {
                        if (Platform.OS === "ios") {
                          void Haptics.selectionAsync();
                        }
                        setSelectedId(category.id);
                      }}
                      style={({ pressed }) => [
                        styles.categoryRow,
                        selected ? styles.categoryRowSelected : null,
                        category.isArchived ? styles.categoryRowArchived : null,
                        { opacity: pressed ? 0.58 : 1 },
                      ]}>
                      <View
                        style={[
                          styles.categoryThread,
                          { backgroundColor: category.color },
                        ]}
                      />
                      <View style={styles.categoryIcon}>
                        <MaterialCommunityIcons
                          color={selected ? category.color : palette.textQuiet}
                          name={category.icon as never}
                          size={18}
                        />
                      </View>
                      <View
                        style={[
                          styles.categoryCopy,
                          stackCategoryStatus ? styles.categoryCopyStacked : null,
                        ]}>
                        <Text
                          style={[
                            styles.categoryLabel,
                            stackCategoryStatus
                              ? styles.categoryLabelStacked
                              : null,
                            selected ? styles.categoryLabelSelected : null,
                          ]}>
                          {category.label}
                        </Text>
                        <Text style={styles.categoryStatus}>
                          {category.isArchived
                            ? "ARCHIVED"
                            : selected
                              ? "EDITING"
                              : "SELECT"}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {selectedCategory ? (
              <>
                <View style={styles.section}>
                  <FinanceField
                    label="Category label"
                    maxLength={64}
                    onChangeText={(label) => patchSelected({ label })}
                    placeholder="Category name"
                    value={selectedCategory.label}
                  />
                  {selectedCategory.id !== UNCATEGORIZED_CATEGORY_ID ? (
                    <View style={styles.archiveActionWrap}>
                      <ActionButton
                        icon={
                          selectedCategory.isArchived
                            ? "restore"
                            : "archive-outline"
                        }
                        label={
                          selectedCategory.isArchived
                            ? "Restore category"
                            : "Archive category"
                        }
                        onPress={() =>
                          patchSelected({
                            isArchived: !selectedCategory.isArchived,
                          })
                        }
                        tone={selectedCategory.isArchived ? "quiet" : "danger"}
                      />
                    </View>
                  ) : null}
                </View>

                <View style={styles.section}>
                  <View style={styles.sectionTopline}>
                    <Text style={styles.sectionLabel}>ICON</Text>
                    <Text style={styles.sectionValue}>
                      {selectedCategory.icon.replaceAll("-", " ")}
                    </Text>
                  </View>
                  <View style={styles.chipGrid}>
                    {ICON_OPTIONS.map((icon) => (
                      <IconChip
                        color={selectedCategory.color}
                        key={icon}
                        name={icon}
                        onPress={() => patchSelected({ icon })}
                        selected={selectedCategory.icon === icon}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.sectionLast}>
                  <View style={styles.sectionTopline}>
                    <Text style={styles.sectionLabel}>SIGNAL COLOUR</Text>
                    <Text style={styles.sectionValue}>
                      {selectedCategory.color.toLocaleUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.colorGrid}>
                    {COLOR_OPTIONS.map((color) => (
                      <ColorChip
                        color={color}
                        key={color}
                        onPress={() => patchSelected({ color })}
                        selected={selectedCategory.color === color}
                      />
                    ))}
                  </View>
                </View>
              </>
            ) : null}
          </ScrollView>

          <View
            style={[
              styles.footer,
              { paddingBottom: Math.max(insets.bottom, 18) },
            ]}>
            <ActionButton
              label="Save category system"
              loading={isSaving}
              onPress={() => void handleSave()}
            />
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  modalRoot: {
    backgroundColor: withAlpha(palette.black, 0.74),
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: palette.canvasRaised,
    borderColor: palette.lineStrong,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    maxHeight: "90%",
    overflow: "hidden",
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: -18 },
    shadowOpacity: 0.42,
    shadowRadius: 34,
    elevation: 28,
  },
  handleWrap: { alignItems: "center", paddingBottom: 5, paddingTop: 11 },
  handle: {
    backgroundColor: palette.lineStrong,
    borderRadius: 999,
    height: 4,
    width: 42,
  },
  header: {
    alignItems: "flex-start",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingBottom: 16,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  headerCopy: { flex: 1, paddingRight: 18 },
  eyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.72,
    marginBottom: 7,
  },
  title: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(24),
    letterSpacing: -0.25,
  },
  description: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(9),
    lineHeight: lh(9, 14),
    marginTop: 6,
  },
  closeButton: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  scroll: { flexShrink: 1 },
  scrollContent: { gap: 22, padding: 20 },
  section: {
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    paddingBottom: 20,
  },
  sectionLast: {
    paddingBottom: 4,
  },
  addRow: { gap: 12 },
  addFieldWrap: { flex: 1 },
  archiveActionWrap: { marginTop: 12 },
  sectionTopline: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.68,
  },
  sectionStandaloneLabel: {
    marginBottom: 10,
  },
  sectionValue: {
    color: palette.textQuiet,
    flexShrink: 1,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
  },
  categoryList: { gap: 7 },
  categoryRow: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 54,
    overflow: "hidden",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  categoryRowSelected: { backgroundColor: withAlpha(palette.tint, 0.025) },
  categoryRowArchived: { opacity: 0.55 },
  categoryThread: {
    alignSelf: "stretch",
    marginLeft: -12,
    marginVertical: -10,
    width: 1,
  },
  categoryIcon: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 10,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  categoryCopy: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 10,
    justifyContent: "space-between",
  },
  categoryCopyStacked: {
    alignItems: "flex-start",
    flexDirection: "column",
    gap: 3,
  },
  categoryLabel: {
    color: palette.textMuted,
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  categoryLabelStacked: {
    flex: 0,
  },
  categoryLabelSelected: { color: palette.text },
  categoryStatus: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(6),
  },
  chipGrid: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  iconChip: {
    alignItems: "center",
    backgroundColor: palette.surface,
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 43,
    justifyContent: "center",
    width: 43,
  },
  colorGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  colorChip: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: "row",
    gap: 7,
    height: 38,
    justifyContent: "center",
    width: 55,
  },
  colorChipSelected: {
    backgroundColor: withAlpha(palette.tint, 0.035),
    borderColor: palette.lineStrong,
  },
  colorSignal: { borderRadius: 999, height: 8, width: 8 },
  footer: {
    backgroundColor: palette.canvasRaised,
    borderTopColor: palette.line,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 14,
  },
});
