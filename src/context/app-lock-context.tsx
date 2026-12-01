import AsyncStorage from "@react-native-async-storage/async-storage";
import { UI_PREVIEW_ENABLED } from "@/config/runtime";
import {
  type AppLockFailClosedReason,
  type AppLockReauth,
  type AppLockStorageStatus,
  type PinAttemptState,
  type PinEvaluationResult,
  evaluatePinAttempt,
  formatLockoutDuration,
  getRemainingLockoutMs,
  isValidAppLockPin,
  mergePinAttemptStates,
  parsePinAttemptState,
  resetPinAttemptState,
  resolveAppLockBootstrapState,
  serializePinAttemptState,
  verifySettingChangeReauth,
} from "@/features/security/app-lock-policy";
import { useAuth } from "@/hooks/use-auth";
import { supabaseSignIn } from "@/services/supabase/auth-service";
import { useAppStore } from "@/store/use-app-store";
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import type { PropsWithChildren } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";

export type { AppLockFailClosedReason, AppLockReauth };

export type AppLockUnlockResult = PinEvaluationResult & {
  message?: string;
};

type AppLockContextValue = {
  enabled: boolean;
  failClosedReason: AppLockFailClosedReason | null;
  locked: boolean;
  lockoutUntilMs: number | null;
  failedAttempts: number;
  hasPin: boolean;
  hasHydrated: boolean;
  isReady: boolean;
  useBiometrics: boolean;
  canUseBiometrics: boolean;
  isBiometricsSupported: boolean;
  secureStorageAvailable: boolean;
  biometricLabel: string;
  enableLock: (pin: string, shouldUseBiometrics: boolean) => Promise<void>;
  disableLock: (reauth: AppLockReauth) => Promise<void>;
  updatePin: (pin: string, reauth: AppLockReauth) => Promise<void>;
  setUseBiometrics: (next: boolean, reauth?: AppLockReauth) => Promise<void>;
  unlock: (pin: string) => Promise<AppLockUnlockResult>;
  biometricUnlock: () => Promise<boolean>;
  retrySecurityCheck: () => Promise<void>;
  lock: () => void;
};

const LEGACY_STORAGE_USE_BIOMETRICS =
  "@finance_tracker_app_lock_biometrics";
const SECURE_PIN_KEY_PREFIX = "finance_tracker_app_lock_pin";
const SECURE_ATTEMPTS_KEY_PREFIX = "finance_tracker_app_lock_attempts";
const ASYNC_ATTEMPTS_KEY_PREFIX = "@finance_tracker_app_lock_attempts";

function securePinKey(userId: string) {
  return `${SECURE_PIN_KEY_PREFIX}_${userId}`;
}

function secureAttemptsKey(userId: string) {
  return `${SECURE_ATTEMPTS_KEY_PREFIX}_${userId}`;
}

function asyncAttemptsKey(userId: string) {
  return `${ASYNC_ATTEMPTS_KEY_PREFIX}_${userId}`;
}

function getBiometricLabel(types: LocalAuthentication.AuthenticationType[]) {
  if (types.length > 1) return "Biometrics";
  if (
    types.includes(
      LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION,
    )
  ) {
    return Platform.OS === "ios" ? "Face ID" : "Face unlock";
  }
  if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
    return "Fingerprint";
  }
  if (types.includes(LocalAuthentication.AuthenticationType.IRIS)) return "Iris";
  return "Biometrics";
}

async function readPersistedAttemptState(
  userId: string,
  storageAvailable: boolean,
): Promise<PinAttemptState> {
  const [secureRaw, asyncRaw] = await Promise.all([
    storageAvailable && Platform.OS !== "web"
      ? SecureStore.getItemAsync(secureAttemptsKey(userId)).catch(() => null)
      : Promise.resolve(null),
    AsyncStorage.getItem(asyncAttemptsKey(userId)).catch(() => null),
  ]);
  return mergePinAttemptStates(
    parsePinAttemptState(secureRaw),
    parsePinAttemptState(asyncRaw),
  );
}

async function writePersistedAttemptState(
  userId: string,
  state: PinAttemptState,
  storageAvailable: boolean,
) {
  const serialized = serializePinAttemptState(state);
  await Promise.allSettled([
    storageAvailable && Platform.OS !== "web"
      ? SecureStore.setItemAsync(secureAttemptsKey(userId), serialized)
      : Promise.resolve(),
    AsyncStorage.setItem(asyncAttemptsKey(userId), serialized),
  ]);
}

async function clearPersistedAttemptState(
  userId: string,
  storageAvailable: boolean,
) {
  await Promise.allSettled([
    storageAvailable && Platform.OS !== "web"
      ? SecureStore.deleteItemAsync(secureAttemptsKey(userId))
      : Promise.resolve(),
    AsyncStorage.removeItem(asyncAttemptsKey(userId)),
  ]);
}

export const AppLockContext = createContext<AppLockContextValue | undefined>(
  undefined,
);

export function AppLockProvider({ children }: PropsWithChildren) {
  const { isBootstrapping, user } = useAuth();
  const hasHydrated = useAppStore((state) => state.hasHydrated);
  const storedEnabled = useAppStore((state) => state.appLockEnabled);
  const legacyPin = useAppStore((state) => state.appLockPin);
  const ownerUserId = useAppStore((state) => state.appLockOwnerUserId);
  const biometricsPreference = useAppStore(
    (state) => state.appLockUseBiometrics,
  );
  const setAppLockEnabled = useAppStore((state) => state.setAppLockEnabled);
  const setLegacyPin = useAppStore((state) => state.setAppLockPin);
  const setAppLockOwnerUserId = useAppStore(
    (state) => state.setAppLockOwnerUserId,
  );
  const setAppLockUseBiometrics = useAppStore(
    (state) => state.setAppLockUseBiometrics,
  );

  const [locked, setLocked] = useState(false);
  const [securePin, setSecurePin] = useState<string | null>(null);
  const [storageStatus, setStorageStatus] =
    useState<AppLockStorageStatus>("unavailable");
  const [secureStorageLoaded, setSecureStorageLoaded] = useState(false);
  const [isBiometricsSupported, setIsBiometricsSupported] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState("Biometrics");
  const [capabilitiesLoaded, setCapabilitiesLoaded] = useState(
    UI_PREVIEW_ENABLED,
  );
  const [attemptState, setAttemptState] = useState<PinAttemptState>(
    resetPinAttemptState,
  );
  const [bootstrapGeneration, setBootstrapGeneration] = useState(0);

  const currentUserId = user?.uid ?? null;
  const userEmail = user?.email ?? null;
  const secureStorageAvailable = storageStatus === "ok";

  const resolution = useMemo(
    () =>
      resolveAppLockBootstrapState({
        currentUserId,
        legacyPin,
        ownerUserId,
        securePin,
        storageStatus,
        storedEnabled,
      }),
    [
      currentUserId,
      legacyPin,
      ownerUserId,
      securePin,
      storageStatus,
      storedEnabled,
    ],
  );

  const hasPin = isValidAppLockPin(resolution.effectivePin);
  const enabled = resolution.enabled;
  const failClosedReason = secureStorageLoaded
    ? resolution.failClosedReason
    : null;
  const useBiometrics =
    enabled && biometricsPreference && isBiometricsSupported;
  const canUseBiometrics = useBiometrics;
  const isReady =
    !isBootstrapping &&
    hasHydrated &&
    capabilitiesLoaded &&
    secureStorageLoaded;

  const appStateRef = useRef(AppState.currentState);
  const skipNextAutoLockRef = useRef(false);

  const loadSecurityState = useCallback(async () => {
    if (!hasHydrated || isBootstrapping) return;

    await Promise.resolve();
    setSecureStorageLoaded(false);

    if (Platform.OS === "web") {
      setSecurePin(null);
      setStorageStatus("unavailable");
      if (currentUserId) {
        setAttemptState(await readPersistedAttemptState(currentUserId, false));
      } else {
        setAttemptState(resetPinAttemptState());
      }
      setSecureStorageLoaded(true);
      return;
    }

    if (!currentUserId) {
      setSecurePin(null);
      setStorageStatus("unavailable");
      setAttemptState(resetPinAttemptState());
      setSecureStorageLoaded(true);
      return;
    }

    try {
      const available = await SecureStore.isAvailableAsync();
      if (!available) {
        setSecurePin(null);
        setStorageStatus("unavailable");
        setAttemptState(await readPersistedAttemptState(currentUserId, false));
        return;
      }

      const key = securePinKey(currentUserId);
      let storedPin = await SecureStore.getItemAsync(key);
      const legacyBelongsToCurrentUser =
        !ownerUserId || ownerUserId === currentUserId;

      if (
        !isValidAppLockPin(storedPin) &&
        isValidAppLockPin(legacyPin) &&
        legacyBelongsToCurrentUser
      ) {
        await SecureStore.setItemAsync(key, legacyPin);
        storedPin = legacyPin;
      }

      if (legacyPin != null) setLegacyPin(null);

      setSecurePin(isValidAppLockPin(storedPin) ? storedPin : null);
      setStorageStatus("ok");
      setAttemptState(await readPersistedAttemptState(currentUserId, true));
    } catch (error) {
      console.warn("[app-lock] Failed to load secure PIN:", error);
      setSecurePin(null);
      setStorageStatus("error");
      setAttemptState(await readPersistedAttemptState(currentUserId, false));
    } finally {
      setSecureStorageLoaded(true);
    }
  }, [
    currentUserId,
    hasHydrated,
    isBootstrapping,
    legacyPin,
    ownerUserId,
    setLegacyPin,
  ]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadSecurityState();
    });
    return () => {
      active = false;
    };
  }, [bootstrapGeneration, loadSecurityState]);

  const retrySecurityCheck = useCallback(async () => {
    setBootstrapGeneration((current) => current + 1);
    await loadSecurityState();
  }, [loadSecurityState]);

  const refreshBiometricCapabilities = useCallback(async () => {
    if (Platform.OS === "web") {
      setIsBiometricsSupported(false);
      setBiometricLabel("Biometrics");
      return false;
    }
    try {
      const [hasHardware, isEnrolled, authTypes] = await Promise.all([
        LocalAuthentication.hasHardwareAsync(),
        LocalAuthentication.isEnrolledAsync(),
        LocalAuthentication.supportedAuthenticationTypesAsync(),
      ]);
      const supported = hasHardware && isEnrolled;
      setIsBiometricsSupported(supported);
      setBiometricLabel(getBiometricLabel(authTypes));
      return supported;
    } catch (error) {
      console.warn("[app-lock] Failed to load biometric capabilities:", error);
      setIsBiometricsSupported(false);
      setBiometricLabel("Biometrics");
      return false;
    }
  }, []);

  useEffect(() => {
    if (
      !hasHydrated ||
      !currentUserId ||
      !storedEnabled ||
      !hasPin ||
      ownerUserId
    ) {
      return;
    }
    setAppLockOwnerUserId(currentUserId);
  }, [
    currentUserId,
    hasHydrated,
    hasPin,
    ownerUserId,
    setAppLockOwnerUserId,
    storedEnabled,
  ]);

  useEffect(() => {
    if (!hasHydrated) return;
    let mounted = true;
    const bootstrapCapabilities = async () => {
      try {
        const legacyBiometricsRaw = await AsyncStorage.getItem(
          LEGACY_STORAGE_USE_BIOMETRICS,
        );
        if (legacyBiometricsRaw !== null) {
          if (legacyBiometricsRaw === "true" && !biometricsPreference) {
            setAppLockUseBiometrics(true);
          }
          await AsyncStorage.removeItem(LEGACY_STORAGE_USE_BIOMETRICS);
        }
        await refreshBiometricCapabilities();
      } catch (error) {
        console.warn("[app-lock] Failed to bootstrap security state:", error);
      }
      if (mounted) setCapabilitiesLoaded(true);
    };
    void bootstrapCapabilities();
    return () => {
      mounted = false;
    };
  }, [
    biometricsPreference,
    hasHydrated,
    refreshBiometricCapabilities,
    setAppLockUseBiometrics,
  ]);

  useEffect(() => {
    if (!isReady) return;
    if (skipNextAutoLockRef.current) {
      skipNextAutoLockRef.current = false;
      setLocked(false);
      return;
    }
    setLocked(enabled || failClosedReason !== null);
  }, [currentUserId, enabled, failClosedReason, isReady]);

  useEffect(() => {
    if (!isReady) return;
    const subscription = AppState.addEventListener("change", (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;
      if (
        (enabled || failClosedReason !== null) &&
        (nextState === "background" || nextState === "inactive")
      ) {
        setLocked(true);
      }
      if (previousState !== "active" && nextState === "active") {
        void refreshBiometricCapabilities();
        if (failClosedReason !== null) {
          void loadSecurityState();
        }
      }
    });
    return () => subscription.remove();
  }, [
    enabled,
    failClosedReason,
    isReady,
    loadSecurityState,
    refreshBiometricCapabilities,
  ]);

  const verifyReauth = useCallback(
    async (reauth: AppLockReauth | undefined) => {
      if (!currentUserId) {
        throw new Error("Sign in to modify App Lock.");
      }

      if (!reauth) {
        throw new Error(
          "Verify your current PIN or biometrics before changing App Lock.",
        );
      }

      if (reauth.method === "biometric") {
        if (!canUseBiometrics) {
          throw new Error("Biometric verification is not available.");
        }
        const authResult = await LocalAuthentication.authenticateAsync({
          cancelLabel: "Cancel",
          fallbackLabel: "Use PIN",
          promptMessage: "Verify identity to update App Lock",
        });
        const check = verifySettingChangeReauth({
          attemptState,
          biometricVerified: authResult.success,
          expectedPin: resolution.effectivePin,
          nowMs: Date.now(),
          passwordVerified: false,
          reauth,
        });
        if (!check.ok) {
          throw new Error(check.message ?? "Verification failed.");
        }
        return;
      }

      if (reauth.method === "password") {
        if (UI_PREVIEW_ENABLED || !userEmail || !reauth.password.trim()) {
          throw new Error(
            "Enter your account password to verify your identity.",
          );
        }
        let passwordVerified = false;
        try {
          await supabaseSignIn(userEmail, reauth.password);
          passwordVerified = true;
        } catch {
          passwordVerified = false;
        }
        const check = verifySettingChangeReauth({
          attemptState,
          biometricVerified: false,
          expectedPin: resolution.effectivePin,
          nowMs: Date.now(),
          passwordVerified,
          reauth,
        });
        if (!check.ok) {
          throw new Error("Incorrect account password.");
        }
        return;
      }

      const check = verifySettingChangeReauth({
        attemptState,
        biometricVerified: false,
        expectedPin: resolution.effectivePin,
        nowMs: Date.now(),
        passwordVerified: false,
        reauth,
      });

      setAttemptState(check.nextState);
      await writePersistedAttemptState(
        currentUserId,
        check.nextState,
        secureStorageAvailable,
      );

      if (!check.ok) {
        throw new Error(check.message ?? "Current PIN is incorrect.");
      }
    },
    [
      attemptState,
      canUseBiometrics,
      currentUserId,
      resolution.effectivePin,
      secureStorageAvailable,
      userEmail,
    ],
  );

  const enableLock = useCallback(
    async (nextPin: string, shouldUseBiometrics: boolean) => {
      if (!currentUserId) throw new Error("Sign in to enable App Lock.");
      if (enabled || failClosedReason !== null) {
        throw new Error("App Lock is already configured on this device.");
      }
      if (!isValidAppLockPin(nextPin)) {
        throw new Error("Enter a valid 4-digit PIN.");
      }
      if (!secureStorageAvailable) {
        throw new Error("Secure storage is unavailable on this device.");
      }

      await SecureStore.setItemAsync(securePinKey(currentUserId), nextPin);
      const resetState = resetPinAttemptState();
      await clearPersistedAttemptState(currentUserId, true);
      setAttemptState(resetState);
      setSecurePin(nextPin);
      setStorageStatus("ok");
      skipNextAutoLockRef.current = true;
      setAppLockOwnerUserId(currentUserId);
      setAppLockUseBiometrics(
        Boolean(shouldUseBiometrics && isBiometricsSupported),
      );
      setAppLockEnabled(true);
      setLocked(false);
    },
    [
      currentUserId,
      enabled,
      failClosedReason,
      isBiometricsSupported,
      secureStorageAvailable,
      setAppLockEnabled,
      setAppLockOwnerUserId,
      setAppLockUseBiometrics,
    ],
  );

  const disableLock = useCallback(
    async (reauth: AppLockReauth) => {
      if (!currentUserId) throw new Error("Sign in to manage App Lock.");
      if (enabled || failClosedReason !== null || storedEnabled) {
        await verifyReauth(reauth);
      }

      if (secureStorageAvailable) {
        await SecureStore.deleteItemAsync(securePinKey(currentUserId));
      }
      await clearPersistedAttemptState(currentUserId, secureStorageAvailable);
      setAttemptState(resetPinAttemptState());
      setAppLockEnabled(false);
      setLegacyPin(null);
      setSecurePin(null);
      setAppLockOwnerUserId(null);
      setAppLockUseBiometrics(false);
      setLocked(false);
      await AsyncStorage.removeItem(LEGACY_STORAGE_USE_BIOMETRICS);
    },
    [
      currentUserId,
      enabled,
      failClosedReason,
      secureStorageAvailable,
      setAppLockEnabled,
      setAppLockOwnerUserId,
      setAppLockUseBiometrics,
      setLegacyPin,
      storedEnabled,
      verifyReauth,
    ],
  );

  const updatePin = useCallback(
    async (nextPin: string, reauth: AppLockReauth) => {
      if (!currentUserId) throw new Error("Sign in to update App Lock.");
      if (enabled || failClosedReason !== null) {
        await verifyReauth(reauth);
      }
      if (!isValidAppLockPin(nextPin)) {
        throw new Error("Enter a valid 4-digit PIN.");
      }
      if (!secureStorageAvailable) {
        throw new Error("Secure storage is unavailable on this device.");
      }
      await SecureStore.setItemAsync(securePinKey(currentUserId), nextPin);
      setSecurePin(nextPin);
      setAppLockOwnerUserId(currentUserId);
    },
    [
      currentUserId,
      enabled,
      failClosedReason,
      secureStorageAvailable,
      setAppLockOwnerUserId,
      verifyReauth,
    ],
  );

  const setUseBiometrics = useCallback(
    async (next: boolean, reauth?: AppLockReauth) => {
      const targetValue = Boolean(next && isBiometricsSupported);
      if (enabled && useBiometrics && !targetValue) {
        await verifyReauth(reauth);
      }
      setAppLockUseBiometrics(targetValue);
    },
    [
      enabled,
      isBiometricsSupported,
      setAppLockUseBiometrics,
      useBiometrics,
      verifyReauth,
    ],
  );

  const unlock = useCallback(
    async (attempt: string): Promise<AppLockUnlockResult> => {
      if (!currentUserId || !enabled || failClosedReason !== null) {
        return {
          message: "Security check unavailable.",
          nextState: attemptState,
          ok: false,
          remainingLockoutMs: 0,
          throttled: false,
        };
      }

      const evaluation = evaluatePinAttempt({
        attempt,
        attemptState,
        expectedPin: resolution.effectivePin,
        nowMs: Date.now(),
      });

      setAttemptState(evaluation.nextState);
      await writePersistedAttemptState(
        currentUserId,
        evaluation.nextState,
        secureStorageAvailable,
      );

      if (evaluation.ok) {
        setLocked(false);
        return evaluation;
      }

      const message = evaluation.throttled
        ? `Too many incorrect attempts. Wait ${formatLockoutDuration(evaluation.remainingLockoutMs)}.`
        : "Incorrect PIN. Try again.";
      return { ...evaluation, message };
    },
    [
      attemptState,
      currentUserId,
      enabled,
      failClosedReason,
      resolution.effectivePin,
      secureStorageAvailable,
    ],
  );

  const biometricUnlock = useCallback(async () => {
    if (!canUseBiometrics || failClosedReason !== null) return false;
    const remaining = getRemainingLockoutMs(attemptState, Date.now());
    if (remaining > 0) return false;

    try {
      const result = await LocalAuthentication.authenticateAsync({
        cancelLabel: "Cancel",
        fallbackLabel: "Use PIN",
        promptMessage: "Unlock Finance Tracker",
      });
      if (!result.success) return false;
      if (currentUserId) {
        const cleanState = resetPinAttemptState();
        setAttemptState(cleanState);
        await clearPersistedAttemptState(currentUserId, secureStorageAvailable);
      }
      setLocked(false);
      return true;
    } catch (error) {
      console.warn("[app-lock] Biometric unlock failed:", error);
      return false;
    }
  }, [
    attemptState,
    canUseBiometrics,
    currentUserId,
    failClosedReason,
    secureStorageAvailable,
  ]);

  const lock = useCallback(() => {
    if (enabled || failClosedReason !== null) setLocked(true);
  }, [enabled, failClosedReason]);

  const value = useMemo<AppLockContextValue>(
    () => ({
      biometricLabel,
      biometricUnlock,
      canUseBiometrics,
      disableLock,
      enableLock,
      enabled,
      failClosedReason,
      failedAttempts: attemptState.failedAttempts,
      hasHydrated,
      hasPin,
      isBiometricsSupported,
      isReady,
      lock,
      locked,
      lockoutUntilMs: attemptState.lockedUntilMs,
      retrySecurityCheck,
      secureStorageAvailable,
      setUseBiometrics,
      unlock,
      updatePin,
      useBiometrics,
    }),
    [
      attemptState.failedAttempts,
      attemptState.lockedUntilMs,
      biometricLabel,
      biometricUnlock,
      canUseBiometrics,
      disableLock,
      enableLock,
      enabled,
      failClosedReason,
      hasHydrated,
      hasPin,
      isBiometricsSupported,
      isReady,
      lock,
      locked,
      retrySecurityCheck,
      secureStorageAvailable,
      setUseBiometrics,
      unlock,
      updatePin,
      useBiometrics,
    ],
  );

  return (
    <AppLockContext.Provider value={value}>
      {children}
    </AppLockContext.Provider>
  );
}

export function useAppLock() {
  const context = useContext(AppLockContext);
  if (!context) {
    throw new Error("useAppLock must be used inside AppLockProvider");
  }
  return context;
}
