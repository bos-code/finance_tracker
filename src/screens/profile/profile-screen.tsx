import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { DEFAULT_THEME_ID, THEMES } from "@/theme/themes";
import { useAppearanceStore } from "@/store/use-appearance-store";
import { AppLockSettingsPanel } from "@/components/auth/app-lock-settings-panel";
import { AccountManagerSheet } from "@/components/finance/account-manager-sheet";
import { ActionButton } from "@/components/finance/action-button";
import { FinanceField } from "@/components/finance/finance-field";
import { AppearancePanel } from "@/components/finance/appearance-panel";
import { FinanceSheet } from "@/components/finance/finance-sheet";
import { PageHeading } from "@/components/finance/page-heading";
import { ReminderSettingsSheet } from "@/components/finance/reminder-settings-sheet";
import { Screen } from "@/components/ui/screen";
import { SignalThreads } from "@/components/visuals/signal-threads";
import { TelegramConnectionPanel } from "@/components/finance/telegram-connection-panel";
import {
  ACCOUNT_DELETION_URL,
  PRIVACY_POLICY_URL,
  UI_PREVIEW_ENABLED,
} from "@/config/runtime";
import {
  ACCOUNT_DELETION_CONFIRMATION_TEXT,
  deleteAccountWithReauth,
} from "@/features/auth/account-deletion";
import { changePasswordWithReauth } from "@/features/auth/recovery-links";
import { useAppLock } from "@/context/app-lock-context";
import { useOffline } from "@/context/offline-context";
import { resolveSignOutPlan } from "@/features/auth/session-guard";
import { useAuth } from "@/hooks/use-auth";
import { useReminders } from "@/hooks/use-reminders";
import { useTelegramConnection } from "@/hooks/use-telegram-connection";
import { useWorkspace } from "@/hooks/use-workspace";
import { ROUTES } from "@/navigation/route-names";
import { wipeLocalUserData } from "@/services/offline/offline-store";
import {
  supabaseChangePasswordWithReauth,
  supabaseDeleteAccount,
  supabaseSignIn,
} from "@/services/supabase/auth-service";
import { CURRENCY_OPTIONS, useAppStore } from "@/store/use-app-store";
import { withAlpha } from "@/theme/colors";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import * as SecureStore from "expo-secure-store";
import { router } from "expo-router";
import type { ComponentRef, ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Pressable } from "@/components/ui/pressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type ProfileSheet =
  | "accounts"
  | "name"
  | "currency"
  | "appearance"
  | "security"
  | "password"
  | "connections"
  | "reminders"
  | "privacy"
  | "privacy_policy"
  | "delete_account"
  | "none";

function getInitials(name?: string) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return parts.length === 1
    ? parts[0][0].toLocaleUpperCase()
    : `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase();
}

function SettingsSection({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.settingsSection}>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionLabel}>{label.toLocaleUpperCase()}</Text>
        <View style={styles.sectionRule} />
      </View>
      <View style={styles.sectionRows}>{children}</View>
    </View>
  );
}

function SettingRow({
  description,
  icon,
  label,
  onPress,
  signal,
  tone = "default",
  value,
}: {
  description: string;
  icon: string;
  label: string;
  onPress?: () => void;
  signal?: string;
  tone?: "default" | "danger";
  value?: string;
}) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.settingRow,
        { opacity: pressed ? 0.58 : 1 },
      ]}>
      <View
        style={[
          styles.settingSignal,
          { backgroundColor: signal ?? palette.textQuiet },
        ]}
      />
      <View style={styles.settingIcon}>
        <MaterialCommunityIcons
          color={tone === "danger" ? palette.expense : palette.textMuted}
          name={icon as never}
          size={19}
        />
      </View>
      <View style={styles.settingCopy}>
        <Text
          style={[
            styles.settingLabel,
            tone === "danger" ? styles.settingLabelDanger : null,
          ]}>
          {label}
        </Text>
        <Text style={styles.settingDescription}>{description}</Text>
      </View>
      {value ? <Text style={styles.settingValue}>{value}</Text> : null}
      {onPress ? (
        <MaterialCommunityIcons
          color={palette.textQuiet}
          name="chevron-right"
          size={18}
        />
      ) : null}
    </Pressable>
  );
}

function ReadinessRow({
  description,
  label,
  status,
  statusColor,
}: {
  description: string;
  label: string;
  status: string;
  statusColor: string;
}) {
  const styles = useStyles(createStyles);
  return (
    <View style={styles.readinessRow}>
      <View style={[styles.readinessSignal, { backgroundColor: statusColor }]} />
      <View style={styles.readinessCopy}>
        <Text style={styles.readinessLabel}>{label}</Text>
        <Text style={styles.readinessDescription}>{description}</Text>
      </View>
      <Text style={[styles.readinessStatus, { color: statusColor }]}>
        {status.toLocaleUpperCase()}
      </Text>
    </View>
  );
}

export function ProfileScreen({ topSlot }: { topSlot?: ReactNode }) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);
  const insets = useSafeAreaInsets();
  const { signOut, updateName, user } = useAuth();
  const { pendingCount } = useOffline();
  const currency = useAppStore((state) => state.currency);
  const {
    activeAccount,
    errorCode: workspaceError,
    isLoading: workspaceLoading,
    refresh: refreshWorkspace,
    setBaseCurrency,
    workspace,
  } = useWorkspace();
  const {
    biometricLabel,
    enabled: appLockEnabled,
    useBiometrics,
  } = useAppLock();

  const { connection: telegramStatus } = useTelegramConnection();
  const telegramLinked = Boolean(telegramStatus.data);
  const reminders = useReminders();

  const themeId = useAppearanceStore((state) => state.themeId);
  const currentTheme = THEMES[themeId] ?? THEMES[DEFAULT_THEME_ID];
  const [refreshing, setRefreshing] = useState(false);
  const [activeSheet, setActiveSheet] = useState<ProfileSheet>("none");
  const [nameInput, setNameInput] = useState(user?.fullName ?? "");
  const [nameSaving, setNameSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPasswordVisible, setCurrentPasswordVisible] = useState(false);
  const [newPasswordVisible, setNewPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const newPasswordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const confirmPasswordRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePasswordVisible, setDeletePasswordVisible] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteSaving, setDeleteSaving] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteConfirmRef = useRef<ComponentRef<typeof TextInput> | null>(null);

  const displayName =
    user?.fullName?.trim() ||
    (user?.email ? user.email.split("@")[0] : "") ||
    "Guest user";
  const initials = getInitials(displayName);
  const securitySummary = !appLockEnabled
    ? "Off"
    : useBiometrics
      ? `PIN + ${biometricLabel}`
      : "PIN only";
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";

  const resetPasswordForm = useCallback(() => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setCurrentPasswordVisible(false);
    setNewPasswordVisible(false);
    setConfirmPasswordVisible(false);
    setPasswordError(null);
  }, []);

  const resetDeleteForm = useCallback(() => {
    setDeletePassword("");
    setDeletePasswordVisible(false);
    setDeleteConfirmation("");
    setDeleteError(null);
  }, []);

  const openSheet = useCallback(
    (sheet: ProfileSheet) => {
      if (sheet === "name") setNameInput(user?.fullName ?? "");
      if (sheet === "password") resetPasswordForm();
      if (sheet === "delete_account") resetDeleteForm();
      setActiveSheet(sheet);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    },
    [resetDeleteForm, resetPasswordForm, user?.fullName],
  );

  const closeSheet = useCallback(() => setActiveSheet("none"), []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshWorkspace(), telegramStatus.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }, [refreshWorkspace, telegramStatus]);

  const saveName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    try {
      setNameSaving(true);
      await updateName(trimmed);
      closeSheet();
    } catch (error) {
      Alert.alert(
        "Name not updated",
        error instanceof Error ? error.message : "Try again in a moment.",
      );
    } finally {
      setNameSaving(false);
    }
  };

  const savePassword = async () => {
    Keyboard.dismiss();
    setPasswordError(null);

    if (!user?.email) {
      setPasswordError("No account email is available for verification.");
      return;
    }

    try {
      setPasswordSaving(true);
      if (UI_PREVIEW_ENABLED) {
        await changePasswordWithReauth({
          confirmPassword,
          currentPassword,
          email: user.email,
          newPassword,
          updatePassword: async () => undefined,
          verifyCurrentPassword: async () => undefined,
        });
      } else {
        await supabaseChangePasswordWithReauth({
          confirmPassword,
          currentPassword,
          email: user.email,
          newPassword,
        });
      }
      resetPasswordForm();
      closeSheet();
      Alert.alert(
        "Password updated",
        "Your account password has been changed.",
      );
    } catch (error) {
      setPasswordError(
        error instanceof Error
          ? error.message
          : "Could not update your password. Try again.",
      );
    } finally {
      setPasswordSaving(false);
    }
  };

  const openExternalLegalUrl = useCallback(
    async (url: string | undefined, fallbackTitle: string, fallbackBody: string) => {
      if (url) {
        try {
          await Linking.openURL(url);
          return;
        } catch {
          // Fall through to inline information if URL cannot be opened.
        }
      }
      Alert.alert(fallbackTitle, fallbackBody);
    },
    [],
  );

  const clearDeletedUserAppLock = useCallback(async (userId: string) => {
    const store = useAppStore.getState();
    if (store.appLockOwnerUserId === userId || store.appLockEnabled) {
      store.setAppLockEnabled(false);
      store.setAppLockPin(null);
      store.setAppLockOwnerUserId(null);
      store.setAppLockUseBiometrics(false);
    }
    if (Platform.OS !== "web") {
      await Promise.allSettled([
        SecureStore.deleteItemAsync(`finance_tracker_app_lock_pin_${userId}`),
        SecureStore.deleteItemAsync(
          `finance_tracker_app_lock_attempts_${userId}`,
        ),
      ]);
    }
  }, []);

  const handleDeleteAccount = async () => {
    Keyboard.dismiss();
    setDeleteError(null);

    if (!user?.uid || !user.email) {
      setDeleteError("Sign in again before deleting your account.");
      return;
    }

    if (
      deleteConfirmation.trim().toLocaleUpperCase() !==
      ACCOUNT_DELETION_CONFIRMATION_TEXT
    ) {
      setDeleteError(
        `Type "${ACCOUNT_DELETION_CONFIRMATION_TEXT}" to confirm permanent deletion.`,
      );
      return;
    }

    if (!deletePassword) {
      setDeleteError("Enter your current password to verify your identity.");
      return;
    }

    try {
      setDeleteSaving(true);
      if (UI_PREVIEW_ENABLED) {
        await deleteAccountWithReauth({
          email: user.email,
          invokeDeleteAccount: async () => undefined,
          password: deletePassword,
          signOut,
          verifyCurrentPassword: async () => undefined,
          wipeLocalData: async () => {
            await clearDeletedUserAppLock(user.uid);
            await wipeLocalUserData(user.uid);
          },
        });
      } else {
        await deleteAccountWithReauth({
          email: user.email,
          invokeDeleteAccount: async (password) => {
            await supabaseDeleteAccount(password);
          },
          password: deletePassword,
          signOut,
          verifyCurrentPassword: async (email, password) => {
            await supabaseSignIn(email, password);
          },
          wipeLocalData: async () => {
            await clearDeletedUserAppLock(user.uid);
            await wipeLocalUserData(user.uid);
          },
        });
      }

      resetDeleteForm();
      closeSheet();
      router.replace(ROUTES.AUTH as never);
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : "Could not delete your account. Your data is still intact; try again.",
      );
    } finally {
      setDeleteSaving(false);
    }
  };

  const chooseCurrency = async (currencyId: string) => {
    const nextCurrency = CURRENCY_OPTIONS.find(
      (option) => option.id === currencyId,
    );
    if (!nextCurrency) return;
    try {
      await setBaseCurrency(nextCurrency.code);
      closeSheet();
    } catch (error) {
      closeSheet();
      Alert.alert(
        "Currency not changed",
        error instanceof Error
          ? error.message
          : "Your workspace currency could not be updated yet.",
      );
    }
  };

  const handleLogout = () => {
    const initialPlan = resolveSignOutPlan({
      acknowledged: false,
      pendingCount,
    });

    const executeSignOut = async () => {
      const confirmedPlan = resolveSignOutPlan({
        acknowledged: true,
        pendingCount,
      });
      if (!confirmedPlan.proceed) return;
      await signOut();
      router.replace(ROUTES.AUTH as never);
    };

    if (initialPlan.requireWarning) {
      const entryLabel = pendingCount === 1 ? "entry" : "entries";
      const appLockNote = appLockEnabled
        ? " Your local App Lock credential will also be removed."
        : "";
      Alert.alert(
        "Unsynced entries on device",
        `You have ${pendingCount} unsynced ${entryLabel} — they will stay queued on this device for your next sign-in.${appLockNote}`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Sign out",
            style: "destructive",
            onPress: () => {
              void executeSignOut();
            },
          },
        ],
      );
      return;
    }

    Alert.alert(
      "Log out?",
      appLockEnabled
        ? "This device will return to sign in and its local App Lock credential will be removed."
        : "This device will return to the sign-in screen.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Log out",
          style: "destructive",
          onPress: () => {
            void executeSignOut();
          },
        },
      ],
    );
  };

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
            onRefresh={() => void handleRefresh()}
            refreshing={refreshing}
            tintColor={palette.textMuted}
          />
        }
        showsVerticalScrollIndicator={false}>
        <PageHeading
          description="Control the personal workspace, regional defaults, connections, and protection around your financial record."
          eyebrow="CONTROL / PERSONAL"
          title="Profile"
        />

        {topSlot}

        <View style={styles.identityPanel}>
          <View style={styles.identityThread} />
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <View style={styles.identityCopy}>
            <Pressable
              accessibilityLabel="Edit name"
              accessibilityRole="button"
              onPress={() => openSheet("name")}
              style={({ pressed }) => [
                styles.editNameButton,
                { opacity: pressed ? 0.58 : 1 },
              ]}>
              <View style={styles.nameRow}>
                <Text style={styles.displayName}>{displayName}</Text>
                <MaterialCommunityIcons
                  color={palette.textQuiet}
                  name="pencil-outline"
                  size={15}
                />
              </View>
            </Pressable>
            <Text style={styles.email}>{user?.email || "No email"}</Text>
          </View>
        </View>

        <View style={styles.workspacePanel}>
          <View style={styles.workspaceTopline}>
            <Text style={styles.workspaceEyebrow}>WORKSPACE 01</Text>
            <Text style={styles.workspaceStatus}>
              {workspace
                ? "CURRENT"
                : workspaceLoading
                  ? "SYNCING"
                  : "SETUP"}
            </Text>
          </View>
          <Text style={styles.workspaceTitle}>
            {workspace?.name ?? "Personal Finance"}
          </Text>
          <Text style={styles.workspaceDescription}>
            {workspace
              ? `${activeAccount?.name ?? "Cash"} is the default account. Every new entry now carries explicit workspace, account, and currency ownership.`
              : workspaceError === "NETWORK_UNAVAILABLE"
                ? "Connect once to restore this signed-in workspace scope on the device."
                : "The backend is preparing your private workspace and default Cash account."}
          </Text>
          <View style={styles.workspaceMeta}>
            <Text style={styles.workspaceMetaText}>
              {workspace?.default_currency ?? currency.code} BASE
            </Text>
            <View style={styles.workspaceMetaRule} />
            <Text style={styles.workspaceMetaText}>PRIVATE BY DEFAULT</Text>
          </View>
        </View>

        <SettingsSection label="Money and display">
          <SettingRow
            description="Switch the active account, set opening balances, or add new accounts."
            icon="wallet-outline"
            label="Accounts"
            onPress={() => openSheet("accounts")}
            signal={palette.signalCyan}
            value={activeAccount?.name ?? "Cash"}
          />
          <SettingRow
            description="New entries use this base; travel never changes it automatically."
            icon="cash-multiple"
            label="Currency"
            onPress={() => openSheet("currency")}
            signal={palette.signalMoss}
            value={currency.code}
          />
          <SettingRow
            description="Theme, text size, font, and background effects."
            icon="palette-outline"
            label="Appearance"
            onPress={() => openSheet("appearance")}
            signal={palette.signalViolet}
            value={currentTheme.label}
          />
        </SettingsSection>

        <SettingsSection label="Automation">
          <SettingRow
            description="Save entries by chatting with the Finance Tracker bot."
            icon="send-outline"
            label="Telegram"
            onPress={() => openSheet("connections")}
            signal={telegramLinked ? palette.income : palette.signalCyan}
            value={
              telegramStatus.isLoading
                ? "…"
                : telegramStatus.isError
                  ? "Unavailable"
                  : telegramLinked
                    ? "Connected"
                    : "Not linked"
            }
          />
          <SettingRow
            description="Opt-in daily check-ins and goal schedule on this device."
            icon="bell-outline"
            label="Reminders"
            onPress={() => openSheet("reminders")}
            signal={
              reminders.preferences.enabled ? palette.income : palette.signalCyan
            }
            value={reminders.preferences.enabled ? "Active" : "Off"}
          />
        </SettingsSection>

        <SettingsSection label="Privacy and security">
          <SettingRow
            description="Device-local PIN with optional biometric shortcut."
            icon="shield-lock-outline"
            label="App lock"
            onPress={() => openSheet("security")}
            signal={appLockEnabled ? palette.income : palette.textQuiet}
            value={securitySummary}
          />
          <SettingRow
            description="Receipt privacy, AI opt-in boundaries, and data deletion."
            icon="file-lock-outline"
            label="Data controls"
            onPress={() => openSheet("privacy")}
            signal={palette.signalViolet}
            value="Active"
          />
          <SettingRow
            description="How Finance Tracker processes, protects, and deletes your data."
            icon="file-document-outline"
            label="Privacy Policy"
            onPress={() => openSheet("privacy_policy")}
            signal={palette.signalCyan}
            value="Read"
          />
          <SettingRow
            description="Verify your current password to set a new one."
            icon="key-outline"
            label="Change password"
            onPress={() => openSheet("password")}
            signal={palette.textQuiet}
          />
        </SettingsSection>

        <SettingsSection label="Session">
          <SettingRow
            description="Remove this session from the device."
            icon="logout"
            label="Log out"
            onPress={handleLogout}
            signal={palette.textMuted}
          />
          <SettingRow
            description="Permanently erase your account, receipts, goals, and transactions."
            icon="account-remove-outline"
            label="Delete account"
            onPress={() => openSheet("delete_account")}
            signal={palette.expense}
            tone="danger"
          />
        </SettingsSection>

        <View style={styles.footer}>
          <View style={styles.footerRule} />
          <Text style={styles.footerText}>
            {`FINANCE TRACKER / v${appVersion} / ${currentTheme.label.toLocaleUpperCase()} · BY JOHNDERA`}
          </Text>
        </View>
      </ScrollView>

      <FinanceSheet
        description="This name is shown across your personal workspace."
        onClose={closeSheet}
        title="Edit name"
        visible={activeSheet === "name"}>
        <FinanceField
          autoCapitalize="words"
          autoFocus
          label="Full name"
          onChangeText={setNameInput}
          placeholder="Your name"
          value={nameInput}
        />
        <ActionButton
          disabled={!nameInput.trim()}
          label="Save name"
          loading={nameSaving}
          onPress={() => void saveName()}
        />
      </FinanceSheet>

      <FinanceSheet
        description="Pick how the app looks. Changes apply immediately and are remembered on this device."
        onClose={closeSheet}
        title="Appearance"
        visible={activeSheet === "appearance"}>
        {activeSheet === "appearance" ? <AppearancePanel /> : null}
      </FinanceSheet>

      <FinanceSheet
        description="Changing the base affects new entries and display formatting. Historical records keep their original currency and amount."
        onClose={closeSheet}
        title="Currency"
        visible={activeSheet === "currency"}>
        <View style={styles.currencyList}>
          {CURRENCY_OPTIONS.map((option) => {
            const selected = option.id === currency.id;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected }}
                key={option.id}
                onPress={() => void chooseCurrency(option.id)}
                style={({ pressed }) => [
                  styles.currencyRow,
                  { opacity: pressed ? 0.58 : 1 },
                ]}>
                <View style={styles.currencySymbol}>
                  <Text style={styles.currencySymbolText}>{option.symbol}</Text>
                </View>
                <View style={styles.currencyCopy}>
                  <Text style={styles.currencyCode}>{option.code}</Text>
                  <Text style={styles.currencyName}>{option.label}</Text>
                </View>
                {selected ? (
                  <View style={styles.currencySelected}>
                    <MaterialCommunityIcons
                      color={palette.onPrimary}
                      name="check"
                      size={14}
                    />
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </FinanceSheet>

      <FinanceSheet
        description="Link one Telegram account with a short-lived, single-use code. You can disconnect at any time."
        onClose={closeSheet}
        title="Connections"
        visible={activeSheet === "connections"}>
        {activeSheet === "connections" ? <TelegramConnectionPanel /> : null}
      </FinanceSheet>

      <FinanceSheet
        description="How your financial records, private receipts, and optional integrations are protected."
        onClose={closeSheet}
        title="Data controls"
        visible={activeSheet === "privacy"}>
        <ReadinessRow
          description="Database rows are isolated to your signed-in account and personal workspace via Postgres RLS."
          label="Transaction ownership"
          status="Active"
          statusColor={palette.income}
        />
        <ReadinessRow
          description="Receipts live in a private bucket opened only through 60-second signed links; stale uploads expire after 7 days."
          label="Private receipts"
          status="Active"
          statusColor={palette.income}
        />
        <ReadinessRow
          description="Parsed and optional opt-in Gemini AI fields remain drafts until you confirm them."
          label="Review before apply"
          status="Active"
          statusColor={palette.income}
        />
        <ReadinessRow
          description="Permanent self-service deletion removes your private receipts, database rows, local cache, and Auth account."
          label="Account deletion"
          status="Active"
          statusColor={palette.income}
        />
        <View style={styles.sheetActions}>
          <ActionButton
            icon="file-document-outline"
            label="Read Privacy Policy"
            onPress={() => openSheet("privacy_policy")}
            tone="quiet"
          />
          <ActionButton
            icon="open-in-new"
            label="Web deletion guide"
            onPress={() =>
              void openExternalLegalUrl(
                ACCOUNT_DELETION_URL,
                "Account deletion guide",
                "Delete your account anytime inside the app under Profile → Session → Delete account, or follow the published steps in docs/legal/ACCOUNT_DELETION.md when deleting from the web.",
              )
            }
            tone="quiet"
          />
          <ActionButton
            icon="account-remove-outline"
            label="Delete account"
            onPress={() => openSheet("delete_account")}
            tone="danger"
          />
        </View>
      </FinanceSheet>

      <FinanceSheet
        description="Summary of data collection, storage, optional AI assistance, and your deletion rights."
        onClose={closeSheet}
        title="Privacy Policy"
        visible={activeSheet === "privacy_policy"}>
        <ReadinessRow
          description="Email, profile name, signup region, workspace, accounts, transactions, and goals are stored in Supabase Postgres under Row-Level Security."
          label="Core ledger & account"
          status="Encrypted"
          statusColor={palette.income}
        />
        <ReadinessRow
          description="Uploaded PDF/image receipts are stored in the private transaction-receipts bucket and opened via 60-second signed URLs. Orphaned uploads are purged after 7 days."
          label="Private receipt storage"
          status="Private"
          statusColor={palette.income}
        />
        <ReadinessRow
          description="Linking Telegram is optional and revocable. Gemini AI parsing in Telegram is off by default until you send /ai on, and only sends the single message text—never account balances."
          label="Telegram & optional AI"
          status="Opt-in"
          statusColor={palette.signalCyan}
        />
        <ReadinessRow
          description="Finance Tracker never reads SMS messages, never uses Android notification listeners, and never sells or shares data for advertising."
          label="No SMS or ad tracking"
          status="Verified"
          statusColor={palette.income}
        />
        <View style={styles.sheetActions}>
          <ActionButton
            icon="open-in-new"
            label={
              PRIVACY_POLICY_URL
                ? "Open full Privacy Policy"
                : "Full policy details"
            }
            onPress={() =>
              void openExternalLegalUrl(
                PRIVACY_POLICY_URL,
                "Privacy Policy",
                "The complete Privacy Policy is maintained in docs/legal/PRIVACY_POLICY.md and hosted for Google Play Store listings.",
              )
            }
            tone="quiet"
          />
          <ActionButton
            icon="account-remove-outline"
            label="Account deletion options"
            onPress={() => openSheet("delete_account")}
            tone="danger"
          />
        </View>
      </FinanceSheet>

      <FinanceSheet
        description="This permanently removes your login, workspace, transactions, goals, Telegram link, and private receipt files. This cannot be undone."
        onClose={() => {
          if (deleteSaving) return;
          resetDeleteForm();
          closeSheet();
        }}
        title="Delete account"
        visible={activeSheet === "delete_account"}>
        <View style={styles.deleteWarningPanel}>
          <View style={styles.passwordErrorSignal} />
          <View style={styles.deleteWarningCopy}>
            <Text style={styles.deleteWarningTitle}>
              What will be permanently deleted
            </Text>
            <Text style={styles.deleteWarningText}>
              • Your authentication account ({user?.email ?? "signed-in user"}) and profile{"\n"}
              • Your personal workspace, accounts, transactions, drafts, and goals{"\n"}
              • All private receipt files in transaction-receipts{"\n"}
              • Linked Telegram connections and local offline data / App Lock PIN on this device
            </Text>
          </View>
        </View>
        <FinanceField
          autoCapitalize="none"
          autoCorrect={false}
          label="Current password"
          onChangeText={(value) => {
            setDeletePassword(value);
            setDeleteError(null);
          }}
          onSubmitEditing={() => deleteConfirmRef.current?.focus()}
          placeholder="Enter current password"
          returnKeyType="next"
          secureTextEntry={!deletePasswordVisible}
          textContentType="password"
          trailing={
            <Pressable
              accessibilityLabel={
                deletePasswordVisible
                  ? "Hide current password"
                  : "Show current password"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() =>
                setDeletePasswordVisible((visible) => !visible)
              }
              style={({ pressed }) => [
                styles.passwordToggle,
                { opacity: pressed ? 0.5 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.textMuted}
                name={deletePasswordVisible ? "eye-off-outline" : "eye-outline"}
                size={21}
              />
            </Pressable>
          }
          value={deletePassword}
        />
        <FinanceField
          autoCapitalize="characters"
          autoCorrect={false}
          inputRef={deleteConfirmRef}
          label={`Type ${ACCOUNT_DELETION_CONFIRMATION_TEXT} to confirm`}
          onChangeText={(value) => {
            setDeleteConfirmation(value);
            setDeleteError(null);
          }}
          onSubmitEditing={() => void handleDeleteAccount()}
          placeholder={ACCOUNT_DELETION_CONFIRMATION_TEXT}
          returnKeyType="done"
          value={deleteConfirmation}
        />
        {deleteError ? (
          <View accessibilityRole="alert" style={styles.passwordErrorPanel}>
            <View style={styles.passwordErrorSignal} />
            <MaterialCommunityIcons
              color={palette.expense}
              name="alert-circle-outline"
              size={17}
            />
            <Text style={styles.passwordErrorText}>{deleteError}</Text>
          </View>
        ) : null}
        <ActionButton
          disabled={
            !deletePassword ||
            deleteConfirmation.trim().toLocaleUpperCase() !==
              ACCOUNT_DELETION_CONFIRMATION_TEXT
          }
          icon="account-remove-outline"
          label="Permanently delete account"
          loading={deleteSaving}
          onPress={() => void handleDeleteAccount()}
          tone="danger"
        />
        <ActionButton
          disabled={deleteSaving}
          icon="open-in-new"
          label="Web account deletion link"
          onPress={() =>
            void openExternalLegalUrl(
              ACCOUNT_DELETION_URL,
              "Web account deletion",
              "Outside the app, account deletion instructions are published in docs/legal/ACCOUNT_DELETION.md and linked on the Google Play Store listing.",
            )
          }
          tone="quiet"
        />
      </FinanceSheet>

      <FinanceSheet
        description="App lock is device-local and sits inside the signed-in session boundary."
        onClose={closeSheet}
        title="App security"
        visible={activeSheet === "security"}>
        <AppLockSettingsPanel
          isOpen={activeSheet === "security"}
          onClose={closeSheet}
        />
      </FinanceSheet>

      <FinanceSheet
        description="Confirm your current password before replacing it."
        onClose={() => {
          if (passwordSaving) return;
          resetPasswordForm();
          closeSheet();
        }}
        title="Change password"
        visible={activeSheet === "password"}>
        <FinanceField
          autoCapitalize="none"
          autoCorrect={false}
          label="Current password"
          onChangeText={(value) => {
            setCurrentPassword(value);
            setPasswordError(null);
          }}
          onSubmitEditing={() => newPasswordRef.current?.focus()}
          placeholder="Enter current password"
          returnKeyType="next"
          secureTextEntry={!currentPasswordVisible}
          textContentType="password"
          trailing={
            <Pressable
              accessibilityLabel={
                currentPasswordVisible
                  ? "Hide current password"
                  : "Show current password"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() =>
                setCurrentPasswordVisible((visible) => !visible)
              }
              style={({ pressed }) => [
                styles.passwordToggle,
                { opacity: pressed ? 0.5 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.textMuted}
                name={currentPasswordVisible ? "eye-off-outline" : "eye-outline"}
                size={21}
              />
            </Pressable>
          }
          value={currentPassword}
        />
        <FinanceField
          autoCapitalize="none"
          autoCorrect={false}
          inputRef={newPasswordRef}
          label="New password"
          onChangeText={(value) => {
            setNewPassword(value);
            setPasswordError(null);
          }}
          onSubmitEditing={() => confirmPasswordRef.current?.focus()}
          placeholder="At least 8 characters"
          returnKeyType="next"
          secureTextEntry={!newPasswordVisible}
          textContentType="newPassword"
          trailing={
            <Pressable
              accessibilityLabel={
                newPasswordVisible ? "Hide new password" : "Show new password"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setNewPasswordVisible((visible) => !visible)}
              style={({ pressed }) => [
                styles.passwordToggle,
                { opacity: pressed ? 0.5 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.textMuted}
                name={newPasswordVisible ? "eye-off-outline" : "eye-outline"}
                size={21}
              />
            </Pressable>
          }
          value={newPassword}
        />
        <FinanceField
          autoCapitalize="none"
          autoCorrect={false}
          inputRef={confirmPasswordRef}
          label="Confirm new password"
          onChangeText={(value) => {
            setConfirmPassword(value);
            setPasswordError(null);
          }}
          onSubmitEditing={() => void savePassword()}
          placeholder="Repeat the new password"
          returnKeyType="done"
          secureTextEntry={!confirmPasswordVisible}
          textContentType="newPassword"
          trailing={
            <Pressable
              accessibilityLabel={
                confirmPasswordVisible
                  ? "Hide password confirmation"
                  : "Show password confirmation"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() =>
                setConfirmPasswordVisible((visible) => !visible)
              }
              style={({ pressed }) => [
                styles.passwordToggle,
                { opacity: pressed ? 0.5 : 1 },
              ]}>
              <MaterialCommunityIcons
                color={palette.textMuted}
                name={confirmPasswordVisible ? "eye-off-outline" : "eye-outline"}
                size={21}
              />
            </Pressable>
          }
          value={confirmPassword}
        />
        {passwordError ? (
          <View accessibilityRole="alert" style={styles.passwordErrorPanel}>
            <View style={styles.passwordErrorSignal} />
            <MaterialCommunityIcons
              color={palette.expense}
              name="alert-circle-outline"
              size={17}
            />
            <Text style={styles.passwordErrorText}>{passwordError}</Text>
          </View>
        ) : null}
        <ActionButton
          label="Update password"
          loading={passwordSaving}
          onPress={() => void savePassword()}
        />
        <Pressable
          accessibilityRole="button"
          disabled={passwordSaving}
          onPress={() => {
            resetPasswordForm();
            closeSheet();
            router.push(
              (user?.email
                ? {
                    params: { email: user.email },
                    pathname: ROUTES.FORGOT_PASSWORD,
                  }
                : ROUTES.FORGOT_PASSWORD) as never,
            );
          }}
          style={({ pressed }) => [
            styles.forgotPasswordLink,
            { opacity: passwordSaving ? 0.45 : pressed ? 0.56 : 1 },
          ]}>
          <Text style={styles.forgotPasswordText}>
            Forgot your current password?
          </Text>
        </Pressable>
      </FinanceSheet>

      <AccountManagerSheet
        onClose={closeSheet}
        visible={activeSheet === "accounts"}
      />

      <ReminderSettingsSheet
        onClose={closeSheet}
        reminders={reminders}
        visible={activeSheet === "reminders"}
      />
    </Screen>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  content: {
    alignSelf: "center",
    maxWidth: 720,
    paddingHorizontal: 20,
    width: "100%",
  },
  identityPanel: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    paddingBottom: 24,
    position: "relative",
  },
  identityThread: {
    backgroundColor: palette.signalCyan,
    bottom: 24,
    left: 0,
    position: "absolute",
    top: 0,
    width: 1,
  },
  avatar: {
    alignItems: "center",
    borderColor: palette.lineStrong,
    borderRadius: 28,
    borderWidth: 1,
    height: 72,
    justifyContent: "center",
    marginLeft: 16,
    marginRight: 18,
    width: 72,
  },
  avatarText: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(24),
  },
  identityCopy: { flex: 1, gap: 6, minWidth: 0 },
  editNameButton: { justifyContent: "center", minHeight: 48 },
  nameRow: { alignItems: "center", flexDirection: "row", gap: 8 },
  displayName: {
    color: palette.text,
    flexShrink: 1,
    fontFamily: fonts.display,
    fontSize: fs(24),
  },
  email: { color: palette.textMuted, fontFamily: fonts.body, fontSize: fs(11) },
  workspacePanel: {
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    paddingVertical: 24,
  },
  workspaceTopline: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "space-between",
  },
  workspaceEyebrow: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.7,
  },
  workspaceStatus: {
    color: palette.income,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
  },
  workspaceTitle: {
    color: palette.text,
    fontFamily: fonts.display,
    fontSize: fs(26),
    marginTop: 12,
  },
  workspaceDescription: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(11),
    lineHeight: lh(11, 17),
    marginTop: 8,
    maxWidth: 460,
  },
  workspaceMeta: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 16,
  },
  workspaceMetaText: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.4,
  },
  workspaceMetaRule: { backgroundColor: palette.lineStrong, height: 1, width: 18 },
  settingsSection: { marginTop: 28 },
  sectionHeading: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    marginBottom: 12,
  },
  sectionLabel: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    letterSpacing: 0.8,
  },
  sectionRule: { backgroundColor: palette.line, flex: 1, height: 1 },
  sectionRows: { borderTopColor: palette.line, borderTopWidth: 1 },
  settingRow: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 78,
    paddingVertical: 12,
    position: "relative",
  },
  settingSignal: { height: 30, marginRight: 12, width: 1 },
  settingIcon: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 12,
    borderWidth: 1,
    height: 38,
    justifyContent: "center",
    marginRight: 12,
    width: 38,
  },
  settingCopy: { flex: 1, gap: 4, marginRight: 10, minWidth: 0 },
  settingLabel: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
  },
  settingLabelDanger: { color: palette.expense },
  settingDescription: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(9),
    lineHeight: lh(9, 14),
  },
  settingValue: {
    color: palette.textMuted,
    fontFamily: fonts.ledger,
    fontSize: fs(8),
    marginRight: 6,
    maxWidth: "40%",
    textAlign: "right",
  },
  footer: { alignItems: "center", gap: 12, marginTop: 32 },
  footerRule: { backgroundColor: palette.line, height: 1, width: 54 },
  footerText: {
    color: palette.textQuiet,
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    letterSpacing: 0.45,
    textAlign: "center",
  },
  currencyList: { borderTopColor: palette.line, borderTopWidth: 1 },
  currencyRow: {
    alignItems: "center",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 64,
    paddingVertical: 12,
  },
  currencySymbol: {
    alignItems: "center",
    borderColor: palette.line,
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: "center",
    marginRight: 12,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 6,
  },
  currencySymbolText: {
    color: palette.textMuted,
    fontFamily: fonts.display,
    fontSize: fs(16),
  },
  currencyCopy: { flex: 1, gap: 4, minWidth: 0 },
  currencyCode: {
    color: palette.text,
    fontFamily: fonts.ledger,
    fontSize: fs(9),
  },
  currencyName: { color: palette.textQuiet, fontFamily: fonts.body, fontSize: fs(9) },
  currencySelected: {
    alignItems: "center",
    backgroundColor: palette.text,
    borderRadius: 10,
    height: 26,
    justifyContent: "center",
    width: 26,
  },
  sheetActions: {
    gap: 10,
    marginTop: 14,
  },
  deleteWarningPanel: {
    backgroundColor: withAlpha(palette.expense, 0.05),
    borderColor: withAlpha(palette.expense, 0.28),
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    paddingLeft: 16,
    position: "relative",
  },
  deleteWarningCopy: { gap: 6 },
  deleteWarningTitle: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(13),
  },
  deleteWarningText: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(12),
    lineHeight: lh(12, 18),
  },
  readinessRow: {
    alignItems: "stretch",
    borderBottomColor: palette.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    minHeight: 82,
    paddingVertical: 14,
  },
  readinessSignal: { marginRight: 13, width: 1 },
  readinessCopy: { flex: 1, gap: 5, marginRight: 12, minWidth: 0 },
  readinessLabel: {
    color: palette.text,
    fontFamily: fonts.bodySemiBold,
    fontSize: fs(12),
  },
  readinessDescription: {
    color: palette.textQuiet,
    fontFamily: fonts.body,
    fontSize: fs(9),
    lineHeight: lh(9, 14),
  },
  readinessStatus: {
    alignSelf: "center",
    fontFamily: fonts.ledger,
    fontSize: fs(7),
    maxWidth: "40%",
    textAlign: "right",
  },
  passwordToggle: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
  },
  passwordErrorPanel: {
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
  passwordErrorSignal: {
    backgroundColor: palette.expense,
    bottom: 12,
    left: 0,
    position: "absolute",
    top: 12,
    width: 1,
  },
  passwordErrorText: {
    color: palette.text,
    flex: 1,
    fontFamily: fonts.body,
    fontSize: fs(13),
    lineHeight: lh(13, 19),
  },
  forgotPasswordLink: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
  },
  forgotPasswordText: {
    color: palette.textMuted,
    fontFamily: fonts.bodyBold,
    fontSize: fs(13),
    textDecorationLine: "underline",
  },
});
