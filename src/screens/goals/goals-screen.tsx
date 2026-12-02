import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { PageHeading } from "@/components/finance/page-heading";
import { ReminderSettingsSheet } from "@/components/finance/reminder-settings-sheet";
import { SegmentedControl } from "@/components/finance/segmented-control";
import { StatePanel } from "@/components/finance/state-panel";
import { SummaryRail } from "@/components/finance/summary-rail";
import { CustomCalendar } from "@/components/ui/custom-calendar";
import { SaveFeedback } from "@/components/ui/save-feedback";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { useOffline } from "@/context/offline-context";
import { useAuth } from "@/hooks/use-auth";
import { useReminders } from "@/hooks/use-reminders";
import { useWorkspace } from "@/hooks/use-workspace";
import {
  useContributeToGoal,
  useCreateGoal,
  useDeleteGoal,
  useGoals,
  useUpdateGoal,
} from "@/hooks/use-goals";
import { BackendError } from "@/services/backend/errors";
import {
  generateGoalContributionIdempotencyKey,
  isMissingGoalsTableError,
} from "@/services/supabase/goal-service";
import { CURRENCY_OPTIONS, useAppStore } from "@/store/use-app-store";
import { withAlpha } from "@/theme/colors";
import type { Goal, GoalStatus, GoalType } from "@/types/domain/goal";
import { fromLocalDateString, toLocalDateString } from "@/utils/date";
import { formatMoney, type DisplayCurrency } from "@/utils/money";
import { parseAmountInput } from "@/utils/validators";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Modal,
  PixelRatio,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "@/components/ui/pressable";

type GoalFilter = "all" | "active" | "completed";

type GoalFormState = {
  title: string;
  goalType: GoalType;
  targetAmount: string;
  savedAmount: string;
  targetDate: Date;
  hasTargetDate: boolean;
  notes: string;
  iconName: string;
  color: string;
};

type FeedbackState = {
  visible: boolean;
  type: "success" | "error";
  title?: string;
  message: string;
  primaryActionLabel?: string;
  onPrimaryAction?: () => void;
};

const EMPTY_GOALS: Goal[] = [];

const FILTER_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Active", value: "active" },
  { label: "Complete", value: "completed" },
] satisfies { label: string; value: GoalFilter }[];

const TYPE_OPTIONS = [
  { label: "Savings", value: "saving" },
  { label: "Purchase", value: "item" },
] satisfies { label: string; value: GoalType }[];

const GOAL_ICON_OPTIONS = [
  "target",
  "shield-outline",
  "wallet-outline",
  "laptop",
  "airplane",
  "home-outline",
  "car-sports",
  "gift-outline",
  "briefcase-outline",
  "sofa-outline",
] as const;

// Goal colours are saved with each goal, so they are fixed values that read on
// every theme rather than tokens that change when the theme does.
const GOAL_COLOR_OPTIONS = [
  "#7E9E78",
  "#8E82C9",
  "#63A6B3",
  "#D99A61",
  "#78B68C",
  "#C77B70",
] as const;

const QUICK_CONTRIBUTIONS = [25, 50, 100, 250, 500] as const;

function defaultGoalForm(): GoalFormState {
  return {
    title: "",
    goalType: "saving",
    targetAmount: "",
    savedAmount: "",
    targetDate: new Date(),
    hasTargetDate: false,
    notes: "",
    iconName: GOAL_ICON_OPTIONS[0],
    color: GOAL_COLOR_OPTIONS[0],
  };
}

function goalFormFromGoal(goal: Goal): GoalFormState {
  return {
    title: goal.title,
    goalType: goal.goal_type,
    targetAmount: String(goal.target_amount),
    savedAmount: goal.saved_amount ? String(goal.saved_amount) : "",
    targetDate: goal.target_date
      ? fromLocalDateString(goal.target_date)
      : new Date(),
    hasTargetDate: goal.target_date != null,
    notes: goal.notes ?? "",
    iconName: goal.icon_name,
    color: goal.color,
  };
}

function currencyFor(code: string): DisplayCurrency {
  return (
    CURRENCY_OPTIONS.find((option) => option.code === code) ?? {
      code,
      symbol: `${code} `,
    }
  );
}

function formatGoalAmount(amount: number, currencyCode: string) {
  return formatMoney(amount, currencyFor(currencyCode));
}

function getGoalProgress(goal: Goal) {
  if (goal.target_amount <= 0) return 0;
  return Math.max(0, Math.min(goal.saved_amount / goal.target_amount, 1));
}

function formatGoalDate(date: string | null) {
  if (!date) return "No target date";
  return fromLocalDateString(date).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function compactGoalDate(date: string | null) {
  if (!date) return "NONE";
  return fromLocalDateString(date)
    .toLocaleDateString("en-US", { day: "2-digit", month: "short" })
    .toLocaleUpperCase();
}

function GoalProgressBar({
  color,
  hasSaved,
  progress,
}: {
  color: string;
  hasSaved: boolean;
  progress: number;
}) {
  const styles = useStyles(createStyles);
  const reduceMotion = useReducedMotion();
  const targetRatio = Math.max(0, Math.min(1, hasSaved ? Math.max(progress, 0.01) : progress));
  const animatedRatio = useSharedValue(targetRatio);

  useEffect(() => {
    animatedRatio.set(
      reduceMotion
        ? targetRatio
        : withTiming(targetRatio, {
            duration: 320,
            easing: Easing.out(Easing.cubic),
          }),
    );
  }, [animatedRatio, reduceMotion, targetRatio]);

  const animatedBarStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: Math.max(0, Math.min(1, animatedRatio.value)) }],
  }));

  return (
    <View
      accessibilityLabel={`${Math.round(progress * 100)} percent funded`}
      accessibilityRole="progressbar"
      accessibilityValue={{ max: 100, min: 0, now: Math.round(progress * 100) }}
      style={styles.progressTrack}>
      <Animated.View
        style={[
          styles.progressValue,
          { backgroundColor: color },
          animatedBarStyle,
        ]}
      />
    </View>
  );
}

function GoalLedgerRow({
  goal,
  onAddFunds,
  onDelete,
  onEdit,
  onToggleStatus,
}: {
  goal: Goal;
  onAddFunds: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onToggleStatus: () => void;
}) {
  const { isDark, palette } = useTheme();
  const styles = useStyles(createStyles);
  const progress = getGoalProgress(goal);
  const remaining = Math.max(goal.target_amount - goal.saved_amount, 0);
  const isComplete = goal.status === "completed";
  const isOverdue =
    !isComplete &&
    goal.target_date != null &&
    goal.target_date < toLocalDateString(new Date());
  const statusLabel = isComplete ? "Complete" : isOverdue ? "Overdue" : "Active";
  const statusColor = isComplete
    ? palette.income
    : isOverdue
      ? palette.expense
      : palette.action;

  return (
    <View style={styles.goalRow}>
      <View style={styles.goalTopline}>
        <View
          style={[
            styles.goalIcon,
            { backgroundColor: withAlpha(goal.color, isDark ? 0.24 : 0.14) },
          ]}>
          <MaterialCommunityIcons
            color={palette.text}
            name={goal.icon_name as never}
            size={20}
          />
        </View>
        <View style={styles.goalTitleGroup}>
          <Text numberOfLines={2} style={styles.goalTitle}>
            {goal.title}
          </Text>
          <View style={styles.goalSubtitleRow}>
            <View
              style={[
                styles.goalStatusPill,
                { backgroundColor: withAlpha(statusColor, isDark ? 0.2 : 0.1) },
              ]}>
              <Text style={[styles.goalStatus, { color: statusColor }]}>
                {statusLabel}
              </Text>
            </View>
            <Text style={styles.goalKindLabel}>
              {goal.goal_type === "saving" ? "Savings" : "Purchase"}
            </Text>
          </View>
        </View>
        <View style={styles.goalDateGroup}>
          <Text style={styles.goalDateLabel}>DUE</Text>
          <Text style={styles.goalDate}>{compactGoalDate(goal.target_date)}</Text>
        </View>
      </View>

      {goal.notes ? (
        <Text numberOfLines={2} style={styles.goalNotes}>
          {goal.notes}
        </Text>
      ) : null}

      <View style={styles.goalAmounts}>
        <View style={styles.goalAmountColumn}>
          <Text style={styles.amountLabel}>RESERVED</Text>
          <Text style={styles.amountValue}>
            {formatGoalAmount(goal.saved_amount, goal.currency_code)}
          </Text>
        </View>
        <View style={[styles.goalAmountColumn, styles.goalAmountRight]}>
          <Text style={styles.amountLabel}>TARGET</Text>
          <Text style={styles.amountValue}>
            {formatGoalAmount(goal.target_amount, goal.currency_code)}
          </Text>
        </View>
      </View>

      <GoalProgressBar
        color={goal.color}
        hasSaved={goal.saved_amount > 0}
        progress={progress}
      />
      <View style={styles.progressMeta}>
        <Text style={styles.progressPercent}>{Math.round(progress * 100)}%</Text>
        <Text style={styles.progressRemaining}>
          {remaining > 0
            ? `${formatGoalAmount(remaining, goal.currency_code)} remaining`
            : "Target funded"}
        </Text>
      </View>

      <View style={styles.goalActions}>
        {!isComplete ? (
          <Pressable
            accessibilityRole="button"
            onPress={onAddFunds}
            style={({ pressed }) => [
              styles.goalPrimaryAction,
              { opacity: pressed ? 0.62 : 1 },
            ]}>
            <MaterialCommunityIcons color={palette.onAction} name="plus" size={15} />
            <Text style={styles.goalPrimaryActionText}>Add funds</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={onEdit}
          style={({ pressed }) => [
            styles.goalTextAction,
            { opacity: pressed ? 0.56 : 1 },
          ]}>
          <Text style={styles.goalTextActionLabel}>Edit</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onToggleStatus}
          style={({ pressed }) => [
            styles.goalTextAction,
            { opacity: pressed ? 0.56 : 1 },
          ]}>
          <Text style={styles.goalTextActionLabel}>
            {isComplete ? "Reopen" : "Complete"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`Delete ${goal.title}`}
          accessibilityRole="button"
          onPress={onDelete}
          style={({ pressed }) => [
            styles.goalDeleteAction,
            { opacity: pressed ? 0.5 : 1 },
          ]}>
          <MaterialCommunityIcons
            color={palette.textQuiet}
            name="trash-can-outline"
            size={16}
          />
        </Pressable>
      </View>
    </View>
  );
}

export function GoalsScreen() {
  const { fs, palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { isOnline } = useOffline();
  const { user } = useAuth();
  const currency = useAppStore((state) => state.currency);
  const { workspace } = useWorkspace();
  const goalsQuery = useGoals();
  const goals = goalsQuery.data ?? EMPTY_GOALS;
  const createGoalMutation = useCreateGoal();
  const updateGoalMutation = useUpdateGoal();
  const deleteGoalMutation = useDeleteGoal();
  const contributeToGoalMutation = useContributeToGoal();
  const contributionIdempotencyKeyRef = useRef<string>("");
  const contributionSubmittedRef = useRef(false);

  const [filter, setFilter] = useState<GoalFilter>("all");
  const [goalSheetOpen, setGoalSheetOpen] = useState(false);
  const [reminderSheetOpen, setReminderSheetOpen] = useState(false);
  const reminders = useReminders();
  const [contributeSheetOpen, setContributeSheetOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
  const [form, setForm] = useState<GoalFormState>(() => defaultGoalForm());
  const [formError, setFormError] = useState("");
  const [contributionAmount, setContributionAmount] = useState("");
  const [contributionError, setContributionError] = useState("");
  const [feedback, setFeedback] = useState<FeedbackState>({
    visible: false,
    type: "success",
    message: "",
  });

  const filteredGoals = useMemo(
    () =>
      filter === "all"
        ? goals
        : goals.filter((goal) => goal.status === filter),
    [filter, goals],
  );
  const activeGoals = useMemo(
    () => goals.filter((goal) => goal.status === "active"),
    [goals],
  );
  const completedGoals = goals.length - activeGoals.length;
  const currencyGoals = useMemo(
    () => goals.filter((goal) => goal.currency_code === currency.code),
    [currency.code, goals],
  );
  const selectedCurrencySaved = useMemo(
    () => currencyGoals.reduce((sum, goal) => sum + goal.saved_amount, 0),
    [currencyGoals],
  );
  const selectedCurrencyTarget = useMemo(
    () => currencyGoals.reduce((sum, goal) => sum + goal.target_amount, 0),
    [currencyGoals],
  );
  const formattedReserveAmount = formatMoney(selectedCurrencySaved, currency);
  const systemFontScale = PixelRatio.getFontScale();
  const androidReserveFontSize =
    Platform.OS === "android"
      ? formattedReserveAmount.length > 14 || systemFontScale >= 1.5
        ? fs(28)
        : formattedReserveAmount.length > 10
          ? fs(34)
          : undefined
      : undefined;
  const nearestGoal = useMemo(
    () =>
      [...activeGoals]
        .filter((goal) => goal.target_date != null)
        .sort((first, second) =>
          (first.target_date ?? "").localeCompare(second.target_date ?? ""),
        )[0],
    [activeGoals],
  );

  const goalSheetBusy =
    createGoalMutation.isPending || updateGoalMutation.isPending;
  const contributionBusy = contributeToGoalMutation.isPending;

  const dismissFeedback = () => {
    setFeedback((current) => ({
      ...current,
      visible: false,
      primaryActionLabel: undefined,
      onPrimaryAction: undefined,
    }));
  };

  const openCreateGoal = () => {
    setEditingGoal(null);
    setForm(defaultGoalForm());
    setFormError("");
    setGoalSheetOpen(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const openEditGoal = (goal: Goal) => {
    setEditingGoal(goal);
    setForm(goalFormFromGoal(goal));
    setFormError("");
    setGoalSheetOpen(true);
  };

  const closeGoalSheet = () => {
    setGoalSheetOpen(false);
    setCalendarOpen(false);
    setEditingGoal(null);
    setForm(defaultGoalForm());
    setFormError("");
  };

  const openContribution = (goal: Goal) => {
    contributionIdempotencyKeyRef.current =
      generateGoalContributionIdempotencyKey();
    contributionSubmittedRef.current = false;
    setSelectedGoal(goal);
    setContributionAmount("");
    setContributionError("");
    setContributeSheetOpen(true);
  };

  const closeContributionSheet = () => {
    contributionIdempotencyKeyRef.current = "";
    contributionSubmittedRef.current = false;
    setContributeSheetOpen(false);
    setSelectedGoal(null);
    setContributionAmount("");
    setContributionError("");
  };

  const handleContributionAmountChange = (nextAmount: string) => {
    setContributionAmount(nextAmount);
    if (contributionError) setContributionError("");
    if (contributionSubmittedRef.current) {
      contributionIdempotencyKeyRef.current =
        generateGoalContributionIdempotencyKey();
      contributionSubmittedRef.current = false;
    }
  };

  const showErrorFeedback = (title: string, message: string) => {
    setFeedback({ visible: true, type: "error", title, message });
  };

  const handleSaveGoal = async () => {
    if (!user?.uid) {
      showErrorFeedback("Sign in required", "Sign in to create and manage goals.");
      return;
    }
    if (!workspace) {
      showErrorFeedback(
        "Workspace not ready",
        "Connect once while your personal workspace is prepared.",
      );
      return;
    }

    const title = form.title.trim();
    const parsedTarget = parseAmountInput(form.targetAmount);
    const parsedSaved = parseAmountInput(form.savedAmount, { allowZero: true });

    if (!title) {
      setFormError("Give this goal a name so it is easy to recognize.");
      return;
    }
    if (!parsedTarget.ok) {
      setFormError(parsedTarget.message);
      return;
    }
    if (!parsedSaved.ok) {
      setFormError(parsedSaved.message);
      return;
    }
    const targetAmount = parsedTarget.value;
    const savedAmount = parsedSaved.value;

    const nextStatus: GoalStatus =
      savedAmount >= targetAmount ? "completed" : "active";
    const payload = {
      title,
      goal_type: form.goalType,
      target_amount: targetAmount,
      saved_amount: savedAmount,
      currency_code: editingGoal?.currency_code ?? currency.code,
      target_date: form.hasTargetDate
        ? toLocalDateString(form.targetDate)
        : null,
      notes: form.notes.trim() || null,
      icon_name: form.iconName,
      color: form.color,
      status: nextStatus,
      completed_at:
        nextStatus === "completed"
          ? editingGoal?.completed_at ?? new Date().toISOString()
          : null,
    };

    try {
      setFormError("");
      const wasEditing = editingGoal != null;
      const savedGoal = editingGoal
        ? await updateGoalMutation.mutateAsync({
            id: editingGoal.id,
            payload,
          })
        : await createGoalMutation.mutateAsync({
            user_id: user.uid,
            workspace_id: workspace.id,
            ...payload,
          });

      closeGoalSheet();
      setFeedback({
        visible: true,
        type: "success",
        title: wasEditing ? "Goal updated" : "Goal created",
        message: wasEditing
          ? "Your plan now reflects the new details."
          : "Your new plan is ready for contributions.",
        primaryActionLabel:
          !wasEditing && savedGoal.status === "active"
            ? "Add first funds"
            : undefined,
        onPrimaryAction:
          !wasEditing && savedGoal.status === "active"
            ? () => {
                dismissFeedback();
                openContribution(savedGoal);
              }
            : undefined,
      });
    } catch (saveError) {
      setFormError(
        saveError instanceof Error
          ? saveError.message
          : "We could not save this goal right now.",
      );
    }
  };

  const handleContribution = async () => {
    if (!selectedGoal) return;
    const parsedContribution = parseAmountInput(contributionAmount);
    if (!parsedContribution.ok) {
      setContributionError(parsedContribution.message);
      return;
    }
    const amount = parsedContribution.value;
    const idempotencyKey =
      contributionIdempotencyKeyRef.current ||
      generateGoalContributionIdempotencyKey();
    contributionIdempotencyKeyRef.current = idempotencyKey;
    contributionSubmittedRef.current = true;

    try {
      setContributionError("");
      const result = await contributeToGoalMutation.mutateAsync({
        goalId: selectedGoal.id,
        amount,
        idempotencyKey,
        workspaceId: workspace?.id ?? selectedGoal.workspace_id,
      });
      const updatedGoal = result.goal;
      closeContributionSheet();
      setFeedback({
        visible: true,
        type: "success",
        title: updatedGoal.status === "completed" ? "Goal funded" : "Funds added",
        message:
          updatedGoal.status === "completed"
            ? `${updatedGoal.title} has reached its target.`
            : `${formatGoalAmount(amount, updatedGoal.currency_code)} added to ${updatedGoal.title}.`,
      });
    } catch (saveError) {
      if (saveError instanceof BackendError && saveError.code === "CONFLICT") {
        contributionIdempotencyKeyRef.current =
          generateGoalContributionIdempotencyKey();
        contributionSubmittedRef.current = false;
      }
      setContributionError(
        saveError instanceof Error
          ? saveError.message
          : "We could not update this goal right now.",
      );
    }
  };

  const handleToggleStatus = async (goal: Goal) => {
    const nextStatus: GoalStatus =
      goal.status === "completed" ? "active" : "completed";
    try {
      await updateGoalMutation.mutateAsync({
        id: goal.id,
        payload: {
          status: nextStatus,
          completed_at:
            nextStatus === "completed" ? new Date().toISOString() : null,
        },
      });
      setFeedback({
        visible: true,
        type: "success",
        title: nextStatus === "completed" ? "Goal completed" : "Goal reopened",
        message:
          nextStatus === "completed"
            ? `${goal.title} is now marked complete.`
            : `${goal.title} is active again.`,
      });
    } catch (saveError) {
      showErrorFeedback(
        "Update failed",
        saveError instanceof Error
          ? saveError.message
          : "We could not update this goal right now.",
      );
    }
  };

  const handleDeleteGoal = (goal: Goal) => {
    Alert.alert(
      "Delete goal?",
      `This will remove ${goal.title} and its current progress.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteGoalMutation.mutateAsync(goal.id);
              setFeedback({
                visible: true,
                type: "success",
                title: "Goal deleted",
                message: `${goal.title} was removed.`,
              });
            } catch (deleteError) {
              showErrorFeedback(
                "Delete failed",
                deleteError instanceof Error
                  ? deleteError.message
                  : "We could not delete this goal right now.",
              );
            }
          },
        },
      ],
    );
  };

  const missingGoalsTable = isMissingGoalsTableError(goalsQuery.error);

  return (
    <Screen backgroundColor={palette.canvas} className="px-0">
      <SignalThreads intensity="quiet" />
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 116 + insets.bottom },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            colors={[palette.textMuted]}
            onRefresh={() => void goalsQuery.refetch()}
            refreshing={goalsQuery.isRefetching}
            tintColor={palette.textMuted}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View style={styles.headingRow}>
          <View style={styles.headingCopy}>
            <PageHeading
              description="Give future money a deliberate destination, then move each plan forward without noise."
              eyebrow="PLAN / PERSONAL"
              title="Goals"
            />
          </View>
          <Pressable
            accessibilityLabel="Manage reminder schedule"
            accessibilityRole="button"
            onPress={() => setReminderSheetOpen(true)}
            style={({ pressed }) => [
              styles.reminderButton,
              { opacity: pressed ? 0.62 : 1 },
            ]}>
            <MaterialCommunityIcons
              color={
                reminders.preferences.enabled &&
                reminders.preferences.goalRemindersEnabled
                  ? palette.income
                  : palette.textMuted
              }
              name={
                reminders.preferences.enabled &&
                reminders.preferences.goalRemindersEnabled
                  ? "bell-ring-outline"
                  : "bell-outline"
              }
              size={20}
            />
          </Pressable>
          <Pressable
            accessibilityLabel="Create goal"
            accessibilityRole="button"
            onPress={openCreateGoal}
            style={({ pressed }) => [
              styles.addButton,
              { opacity: pressed ? 0.62 : 1 },
            ]}>
            <MaterialCommunityIcons color={palette.onAction} name="plus" size={20} />
          </Pressable>
        </View>

        {!isOnline ? (
          <View accessibilityRole="text" style={styles.offlineBanner}>
            <View style={styles.offlineSignal} />
            <MaterialCommunityIcons
              color={palette.warning}
              name="wifi-off"
              size={16}
            />
            <Text style={styles.offlineBannerText}>
              Offline — showing saved goals. Reconnect to create or update plans.
            </Text>
          </View>
        ) : null}

        <View style={styles.reservePanel}>
          <Text style={styles.reserveLabel}>Reserved capital · {currency.code}</Text>
          <Text
            accessibilityLabel={`Reserved in ${currency.code}, ${formattedReserveAmount}`}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
            numberOfLines={Platform.OS === "android" ? 2 : 1}
            style={[
              styles.reserveAmount,
              androidReserveFontSize != null
                ? { fontSize: androidReserveFontSize }
                : null,
            ]}>
            {formattedReserveAmount}
          </Text>
          <View style={styles.reserveMeta}>
            <Text style={styles.reserveMetaText}>
              {currencyGoals.length} {currency.code}{" "}
              {currencyGoals.length === 1 ? "plan" : "plans"}
            </Text>
            {selectedCurrencyTarget > 0 ? (
              <>
                <View style={styles.reserveMetaRule} />
                <Text style={styles.reserveMetaText}>
                  {formatMoney(selectedCurrencyTarget, currency)} target
                </Text>
              </>
            ) : null}
          </View>
        </View>

        <SummaryRail
          items={[
            { label: "ACTIVE", value: String(activeGoals.length) },
            { label: "COMPLETE", value: String(completedGoals) },
            {
              label: "NEXT DATE",
              value: compactGoalDate(nearestGoal?.target_date ?? null),
            },
          ]}
        />

        <View style={styles.filterWrap}>
          <SegmentedControl
            accessibilityLabel="Goal filter"
            onChange={(value) => {
              setFilter(value);
              void Haptics.selectionAsync();
            }}
            options={FILTER_OPTIONS}
            value={filter}
          />
        </View>

        <View style={styles.listHeader}>
          <Text style={styles.listHeaderText}>Your goals</Text>
          <View style={styles.listHeaderBadge}>
            <Text style={styles.listHeaderCount}>
              {filteredGoals.length.toString().padStart(2, "0")}
            </Text>
          </View>
        </View>

        {goalsQuery.isLoading ? (
          <StatePanel
            description="Reading your active and completed plans."
            loading
            title="Opening plan ledger"
          />
        ) : goalsQuery.isError ? (
          <StatePanel
            actionLabel="Retry"
            description={
              missingGoalsTable
                ? "The Goals database migration is not installed in this environment."
                : "Your saved plans are untouched. Try loading them again."
            }
            onAction={() => void goalsQuery.refetch()}
            title={missingGoalsTable ? "Goals need setup" : "Goals unavailable"}
          />
        ) : goals.length === 0 ? (
          <StatePanel
            actionLabel="Create goal"
            description="Define a target amount and build toward it one contribution at a time."
            onAction={openCreateGoal}
            title="Start the first plan"
          />
        ) : filteredGoals.length === 0 ? (
          <StatePanel
            actionLabel="Show all"
            description="Choose another filter or create a new plan."
            onAction={() => setFilter("all")}
            title="No goals in this view"
          />
        ) : (
          <View style={styles.goalLedger}>
            {filteredGoals.map((goal) => (
              <GoalLedgerRow
                goal={goal}
                key={goal.id}
                onAddFunds={() => openContribution(goal)}
                onDelete={() => handleDeleteGoal(goal)}
                onEdit={() => openEditGoal(goal)}
                onToggleStatus={() => void handleToggleStatus(goal)}
              />
            ))}
          </View>
        )}
      </ScrollView>

      <FinanceSheet
        description="Amounts keep the goal's original currency when editing."
        onClose={closeGoalSheet}
        title={editingGoal ? "Edit goal" : "Create goal"}
        visible={goalSheetOpen}>
        <View style={styles.formPreview}>
          <View style={[styles.formPreviewThread, { backgroundColor: form.color }]} />
          <View style={styles.formPreviewIcon}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name={form.iconName as never}
              size={19}
            />
          </View>
          <View style={styles.formPreviewCopy}>
            <Text style={styles.formPreviewTitle}>
              {form.title.trim() || "Untitled plan"}
            </Text>
            <Text style={styles.formPreviewMeta}>
              {(() => {
                const previewTarget = parseAmountInput(form.targetAmount);
                return previewTarget.ok
                  ? `TARGET ${formatGoalAmount(
                      previewTarget.value,
                      editingGoal?.currency_code ?? currency.code,
                    )}`
                  : `TARGET / ${editingGoal?.currency_code ?? currency.code}`;
              })()}
            </Text>
          </View>
        </View>

        <SegmentedControl
          accessibilityLabel="Goal type"
          onChange={(goalType) =>
            setForm((current) => ({
              ...current,
              goalType,
              iconName: goalType === "saving" ? "target" : "laptop",
            }))
          }
          options={TYPE_OPTIONS}
          value={form.goalType}
        />

        <FinanceField
          autoCapitalize="sentences"
          label="Goal title"
          onChangeText={(title) => setForm((current) => ({ ...current, title }))}
          placeholder="Emergency reserve"
          value={form.title}
        />

        <View style={styles.amountFields}>
          <View style={styles.amountField}>
            <FinanceField
              keyboardType="decimal-pad"
              label="Target amount"
              onChangeText={(targetAmount) =>
                setForm((current) => ({ ...current, targetAmount }))
              }
              placeholder="0.00"
              value={form.targetAmount}
            />
          </View>
          <View style={styles.amountField}>
            <FinanceField
              keyboardType="decimal-pad"
              label="Already reserved"
              onChangeText={(savedAmount) =>
                setForm((current) => ({ ...current, savedAmount }))
              }
              placeholder="0.00"
              value={form.savedAmount}
            />
          </View>
        </View>

        <View style={styles.dateControl}>
          <View style={styles.dateCopy}>
            <Text style={styles.controlLabel}>TARGET DATE</Text>
            <Text style={styles.controlValue}>
              {form.hasTargetDate
                ? formatGoalDate(toLocalDateString(form.targetDate))
                : "No deadline"}
            </Text>
          </View>
          {form.hasTargetDate ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                setForm((current) => ({ ...current, hasTargetDate: false }))
              }
              style={styles.controlTextButton}>
              <Text style={styles.controlTextButtonLabel}>Remove</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => setCalendarOpen(true)}
            style={styles.controlIconButton}>
            <MaterialCommunityIcons
              color={palette.textMuted}
              name="calendar-blank-outline"
              size={18}
            />
          </Pressable>
        </View>

        <View style={styles.pickerGroup}>
          <Text style={styles.controlLabel}>MARK</Text>
          <View style={styles.iconGrid}>
            {GOAL_ICON_OPTIONS.map((iconName) => {
              const selected = form.iconName === iconName;
              return (
                <Pressable
                  accessibilityLabel={`Goal icon ${iconName}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={iconName}
                  onPress={() =>
                    setForm((current) => ({ ...current, iconName }))
                  }
                  style={[
                    styles.iconOption,
                    selected ? styles.iconOptionSelected : null,
                  ]}>
                  <MaterialCommunityIcons
                    color={selected ? palette.onPrimary : palette.textMuted}
                    name={iconName as never}
                    size={19}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.pickerGroup}>
          <Text style={styles.controlLabel}>SIGNAL THREAD</Text>
          <View style={styles.signalOptions}>
            {GOAL_COLOR_OPTIONS.map((color) => {
              const selected = form.color === color;
              return (
                <Pressable
                  accessibilityLabel="Goal signal color"
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  key={color}
                  onPress={() => setForm((current) => ({ ...current, color }))}
                  style={[
                    styles.signalOption,
                    selected ? styles.signalOptionSelected : null,
                  ]}>
                  <View style={[styles.signalOptionLine, { backgroundColor: color }]} />
                </Pressable>
              );
            })}
          </View>
        </View>

        <FinanceField
          label="Notes"
          multiline
          onChangeText={(notes) => setForm((current) => ({ ...current, notes }))}
          placeholder="What is this plan protecting or enabling?"
          value={form.notes}
        />

        {formError ? <Text style={styles.formError}>{formError}</Text> : null}
        <ActionButton
          label={editingGoal ? "Update goal" : "Create goal"}
          loading={goalSheetBusy}
          onPress={() => void handleSaveGoal()}
        />
      </FinanceSheet>

      <FinanceSheet
        description="The amount is added to the goal's current reserved total."
        onClose={closeContributionSheet}
        title="Add to goal"
        visible={contributeSheetOpen}>
        {selectedGoal ? (
          <>
            <View style={styles.contributionSummary}>
              <View
                style={[
                  styles.contributionThread,
                  { backgroundColor: selectedGoal.color },
                ]}
              />
              <View style={styles.contributionCopy}>
                <Text style={styles.contributionTitle}>{selectedGoal.title}</Text>
                <Text style={styles.contributionMeta}>
                  {formatGoalAmount(
                    selectedGoal.saved_amount,
                    selectedGoal.currency_code,
                  )} {" / "}
                  {formatGoalAmount(
                    selectedGoal.target_amount,
                    selectedGoal.currency_code,
                  )}
                </Text>
              </View>
            </View>

            <View style={styles.pickerGroup}>
              <Text style={styles.controlLabel}>QUICK AMOUNTS</Text>
              <ScrollView
                contentContainerStyle={styles.quickAmounts}
                horizontal
                showsHorizontalScrollIndicator={false}>
                {QUICK_CONTRIBUTIONS.map((amount) => (
                  <Pressable
                    accessibilityRole="button"
                    key={amount}
                    onPress={() => handleContributionAmountChange(String(amount))}
                    style={styles.quickAmount}>
                    <Text style={styles.quickAmountText}>
                      {formatGoalAmount(amount, selectedGoal.currency_code)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>

            <FinanceField
              error={contributionError || undefined}
              keyboardType="decimal-pad"
              label="Contribution"
              onChangeText={handleContributionAmountChange}
              placeholder="0.00"
              value={contributionAmount}
            />
            <ActionButton
              label="Add contribution"
              loading={contributionBusy}
              onPress={() => void handleContribution()}
            />
          </>
        ) : null}
      </FinanceSheet>

      <Modal
        animationType="fade"
        onRequestClose={() => setCalendarOpen(false)}
        statusBarTranslucent
        transparent
        visible={calendarOpen}>
        <View style={styles.calendarScrim}>
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.calendarScrollContent}
            showsVerticalScrollIndicator={false}>
            <Pressable
              accessibilityLabel="Close calendar"
              accessibilityRole="button"
              onPress={() => setCalendarOpen(false)}
              style={styles.calendarBackdrop}
            />
            <View style={styles.calendarCardWrap}>
              <CustomCalendar
                onClose={() => setCalendarOpen(false)}
                onSelectDate={(targetDate) =>
                  setForm((current) => ({
                    ...current,
                    targetDate,
                    hasTargetDate: true,
                  }))
                }
                selectedDate={form.targetDate}
              />
            </View>
          </ScrollView>
        </View>
      </Modal>

      <ReminderSettingsSheet
        onClose={() => setReminderSheetOpen(false)}
        reminders={reminders}
        visible={reminderSheetOpen}
      />

      <SaveFeedback
        message={feedback.message}
        onDone={dismissFeedback}
        onPrimaryAction={feedback.onPrimaryAction}
        primaryActionLabel={feedback.primaryActionLabel}
        title={feedback.title}
        type={feedback.type}
        visible={feedback.visible}
      />
    </Screen>
  );
}

const createStyles = ({ isDark, palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  content: {
    alignSelf: "center",
    maxWidth: 720,
    paddingHorizontal: 20,
    width: "100%",
  },
  headingRow: { alignItems: "center", flexDirection: "row" },
  headingCopy: { flex: 1 },
  reminderButton: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderRadius: 14,
    borderWidth: 1,
    height: 46,
    justifyContent: "center",
    marginLeft: 10,
    minHeight: 46,
    minWidth: 46,
    width: 46,
  },
  addButton: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderRadius: 14,
    height: 46,
    justifyContent: "center",
    marginLeft: 8,
    minHeight: 46,
    minWidth: 46,
    width: 46,
  },
  offlineBanner: {
    alignItems: "center",
    backgroundColor: palette.surfaceRaised,
    borderColor: palette.line,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  offlineSignal: {
    alignSelf: "stretch",
    backgroundColor: palette.warning,
    width: 2,
  },
  offlineBannerText: {
    color: palette.textMuted,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(11),
    lineHeight: lh(11, 16),
  },
  reservePanel: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 20,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    marginBottom: 10,
    padding: 18,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.18 : 0.04,
    shadowRadius: 8,
  },
  reserveLabel: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
  },
  reserveAmount: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(38),
    fontVariant: ["tabular-nums"],
    letterSpacing: -1,
    marginTop: 8,
  },
  reserveMeta: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  reserveMetaText: {
    color: palette.textMuted,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(12),
  },
  reserveMetaRule: {
    backgroundColor: palette.lineStrong,
    borderRadius: 2,
    height: 3,
    width: 3,
  },
  filterWrap: { marginTop: 12 },
  listHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    justifyContent: "space-between",
    marginBottom: 8,
    marginTop: 14,
  },
  listHeaderText: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
    fontSize: fs(16),
  },
  listHeaderBadge: {
    backgroundColor: palette.surfaceRaised,
    borderColor: palette.line,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  listHeaderCount: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(10),
  },
  goalLedger: { gap: 12 },
  goalRow: {
    backgroundColor: palette.surfaceRaised,
    borderColor: withAlpha(palette.line, isDark ? 0.9 : 0.8),
    borderCurve: "continuous",
    borderRadius: 20,
    borderWidth: 1,
    elevation: isDark ? 0 : 1,
    padding: 18,
    shadowColor: palette.black,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: isDark ? 0.18 : 0.04,
    shadowRadius: 8,
  },
  goalTopline: { alignItems: "center", flexDirection: "row" },
  goalIcon: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 13,
    height: 42,
    justifyContent: "center",
    marginRight: 12,
    width: 42,
  },
  goalTitleGroup: { flex: 1, gap: 5, marginRight: 10, minWidth: 0 },
  goalTitle: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
    fontSize: fs(16),
  },
  goalSubtitleRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  goalStatusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  goalStatus: {
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(10),
  },
  goalKindLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(11),
  },
  goalDateGroup: { alignItems: "flex-end", flexShrink: 0, gap: 3 },
  goalDateLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
  },
  goalDate: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(11),
  },
  goalNotes: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 18),
    marginTop: 12,
    maxWidth: 420,
  },
  goalAmounts: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    justifyContent: "space-between",
    marginTop: 16,
  },
  goalAmountColumn: {
    flexShrink: 1,
    minWidth: 0,
  },
  goalAmountRight: { alignItems: "flex-end" },
  amountLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  amountValue: {
    color: palette.text,
    fontFamily: fonts.bodyBold,
    fontSize: fs(14),
    fontVariant: ["tabular-nums"],
  },
  progressTrack: {
    backgroundColor: isDark
      ? palette.surface
      : withAlpha(palette.line, 0.7),
    borderRadius: 999,
    height: 8,
    marginTop: 12,
    overflow: "hidden",
  },
  progressValue: {
    borderRadius: 999,
    height: 8,
    transformOrigin: "left",
    width: "100%",
  },
  progressMeta: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
    marginTop: 8,
  },
  progressPercent: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    fontVariant: ["tabular-nums"],
  },
  progressRemaining: {
    color: palette.textQuiet,
    flexShrink: 1,
    fontFamily: fonts.body,
    fontSize: fs(9),
  },
  goalActions: {
    alignItems: "center",
    columnGap: 12,
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 18,
    rowGap: 8,
  },
  goalPrimaryAction: {
    alignItems: "center",
    backgroundColor: palette.action,
    borderRadius: 12,
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 14,
  },
  goalPrimaryActionText: {
    color: palette.onAction,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(10),
  },
  goalTextAction: {
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 10,
  },
  goalTextActionLabel: {
    color: palette.textMuted,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(10),
  },
  goalDeleteAction: {
    alignItems: "center",
    justifyContent: "center",
    marginLeft: "auto",
    minHeight: 48,
    minWidth: 48,
  },
  formPreview: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingBottom: 18,
    position: "relative",
  },
  formPreviewThread: { bottom: 18, left: 0, position: "absolute", top: 0, width: 1 },
  formPreviewIcon: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 13,
    borderWidth: 1,
    height: 42,
    justifyContent: "center",
    marginLeft: 14,
    marginRight: 12,
    width: 42,
  },
  formPreviewCopy: { flex: 1, gap: 5, minWidth: 0 },
  formPreviewTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(19),
  },
  formPreviewMeta: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.4,
  },
  amountFields: { flexDirection: "column", gap: 12 },
  amountField: { width: "100%" },
  dateControl: {
    alignItems: "center",
    borderBottomColor: palette.lineStrong,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 64,
  },
  dateCopy: { flex: 1, gap: 6, minWidth: 0 },
  controlLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.75,
  },
  controlValue: {
    color: palette.text,
    fontFamily: fonts.body,
    fontSize: fs(13),
  },
  controlTextButton: {
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 10,
  },
  controlTextButtonLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(10),
  },
  controlIconButton: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    width: 48,
  },
  pickerGroup: { gap: 11 },
  iconGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  iconOption: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    width: 48,
  },
  iconOptionSelected: {
    backgroundColor: palette.text,
    borderColor: palette.text,
  },
  signalOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  signalOption: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    height: 48,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
    width: 48,
  },
  signalOptionSelected: { borderColor: palette.textMuted },
  signalOptionLine: { height: 1, width: 22 },
  formError: {
    color: palette.expense,
    fontFamily: fonts.body,
    fontSize: fs(11),
    lineHeight: lh(11, 16),
  },
  contributionSummary: {
    alignItems: "stretch",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingBottom: 18,
  },
  contributionThread: { marginRight: 14, width: 1 },
  contributionCopy: { flex: 1, gap: 6, minWidth: 0 },
  contributionTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(21),
  },
  contributionMeta: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
  },
  quickAmounts: { gap: 8 },
  quickAmount: {
    borderColor: palette.line,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 14,
  },
  quickAmountText: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
    fontVariant: ["tabular-nums"],
  },
  calendarScrim: {
    backgroundColor: withAlpha(palette.black, 0.82),
    flex: 1,
  },
  calendarScrollContent: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 18,
    paddingVertical: 24,
  },
  calendarBackdrop: {
    ...StyleSheet.absoluteFill,
  },
  calendarCardWrap: {
    maxWidth: 420,
    width: "100%",
  },
});
