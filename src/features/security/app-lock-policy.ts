export type AppLockStorageStatus = "ok" | "unavailable" | "error";

export type AppLockFailClosedReason =
  | "storage_error"
  | "storage_unavailable"
  | "corrupt_pin";

export type AppLockBootstrapResolution = {
  appliesToCurrentUser: boolean;
  effectivePin: string | null;
  enabled: boolean;
  failClosedReason: AppLockFailClosedReason | null;
  mustMigrateLegacyPin: boolean;
  mustStayLocked: boolean;
  shouldEraseLockSettings: false;
};

export type PinAttemptState = {
  failedAttempts: number;
  lockedUntilMs: number | null;
};

export type PinEvaluationResult = {
  nextState: PinAttemptState;
  ok: boolean;
  remainingLockoutMs: number;
  throttled: boolean;
};

export type AppLockReauth =
  | { method: "biometric" }
  | { method: "password"; password: string }
  | { method: "pin"; pin: string };

export const MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT = 5;
export const LOCKOUT_DURATIONS_MS = [
  30_000,
  60_000,
  120_000,
  300_000,
  900_000,
] as const;
export const MAX_LOCKOUT_MS =
  LOCKOUT_DURATIONS_MS[LOCKOUT_DURATIONS_MS.length - 1];

export function isValidAppLockPin(pin: string | null | undefined): pin is string {
  return typeof pin === "string" && /^\d{4}$/.test(pin);
}

/**
 * Resolves startup/foreground lock state without ever erasing stored lock
 * flags when secure storage is unavailable, fails to read, or holds corrupt state.
 */
export function resolveAppLockBootstrapState({
  currentUserId,
  legacyPin,
  ownerUserId,
  securePin,
  storageStatus,
  storedEnabled,
}: {
  currentUserId: string | null;
  legacyPin: string | null | undefined;
  ownerUserId: string | null;
  securePin: string | null | undefined;
  storageStatus: AppLockStorageStatus;
  storedEnabled: boolean;
}): AppLockBootstrapResolution {
  const appliesToCurrentUser =
    Boolean(currentUserId) && (!ownerUserId || ownerUserId === currentUserId);

  if (!currentUserId || !storedEnabled || !appliesToCurrentUser) {
    return {
      appliesToCurrentUser,
      effectivePin: null,
      enabled: false,
      failClosedReason: null,
      mustMigrateLegacyPin: false,
      mustStayLocked: false,
      shouldEraseLockSettings: false,
    };
  }

  if (storageStatus === "error") {
    return {
      appliesToCurrentUser,
      effectivePin: null,
      enabled: false,
      failClosedReason: "storage_error",
      mustMigrateLegacyPin: false,
      mustStayLocked: true,
      shouldEraseLockSettings: false,
    };
  }

  if (storageStatus === "unavailable") {
    return {
      appliesToCurrentUser,
      effectivePin: null,
      enabled: false,
      failClosedReason: "storage_unavailable",
      mustMigrateLegacyPin: false,
      mustStayLocked: true,
      shouldEraseLockSettings: false,
    };
  }

  if (isValidAppLockPin(securePin)) {
    return {
      appliesToCurrentUser,
      effectivePin: securePin,
      enabled: true,
      failClosedReason: null,
      mustMigrateLegacyPin: false,
      mustStayLocked: true,
      shouldEraseLockSettings: false,
    };
  }

  if (isValidAppLockPin(legacyPin)) {
    return {
      appliesToCurrentUser,
      effectivePin: legacyPin,
      enabled: true,
      failClosedReason: null,
      mustMigrateLegacyPin: true,
      mustStayLocked: true,
      shouldEraseLockSettings: false,
    };
  }

  return {
    appliesToCurrentUser,
    effectivePin: null,
    enabled: false,
    failClosedReason: "corrupt_pin",
    mustMigrateLegacyPin: false,
    mustStayLocked: true,
    shouldEraseLockSettings: false,
  };
}

export function getRemainingLockoutMs(
  state: PinAttemptState,
  nowMs: number,
): number {
  if (state.lockedUntilMs === null) return 0;
  return Math.max(0, state.lockedUntilMs - nowMs);
}

export function recordFailedPinAttempt(
  state: PinAttemptState,
  nowMs: number,
): PinAttemptState {
  const failedAttempts = Math.max(0, Math.floor(state.failedAttempts)) + 1;
  if (failedAttempts < MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT) {
    return {
      failedAttempts,
      lockedUntilMs: null,
    };
  }

  const tierIndex = Math.min(
    failedAttempts - MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
    LOCKOUT_DURATIONS_MS.length - 1,
  );
  const durationMs = LOCKOUT_DURATIONS_MS[tierIndex];

  return {
    failedAttempts,
    lockedUntilMs: nowMs + durationMs,
  };
}

export function resetPinAttemptState(): PinAttemptState {
  return {
    failedAttempts: 0,
    lockedUntilMs: null,
  };
}

export function serializePinAttemptState(state: PinAttemptState): string {
  return JSON.stringify({
    failedAttempts: Math.max(0, Math.floor(state.failedAttempts)),
    lockedUntilMs:
      typeof state.lockedUntilMs === "number" &&
      Number.isFinite(state.lockedUntilMs)
        ? state.lockedUntilMs
        : null,
  });
}

export function parsePinAttemptState(raw: string | null | undefined): PinAttemptState {
  if (!raw) return resetPinAttemptState();
  try {
    const parsed = JSON.parse(raw) as {
      failedAttempts?: unknown;
      lockedUntilMs?: unknown;
    };
    const failedAttempts =
      typeof parsed.failedAttempts === "number" &&
      Number.isInteger(parsed.failedAttempts) &&
      parsed.failedAttempts >= 0
        ? parsed.failedAttempts
        : 0;
    const lockedUntilMs =
      typeof parsed.lockedUntilMs === "number" &&
      Number.isFinite(parsed.lockedUntilMs) &&
      parsed.lockedUntilMs > 0
        ? parsed.lockedUntilMs
        : null;
    return { failedAttempts, lockedUntilMs };
  } catch {
    return resetPinAttemptState();
  }
}

export function mergePinAttemptStates(
  first: PinAttemptState,
  second: PinAttemptState,
): PinAttemptState {
  const failedAttempts = Math.max(first.failedAttempts, second.failedAttempts);
  const firstUntil = first.lockedUntilMs ?? 0;
  const secondUntil = second.lockedUntilMs ?? 0;
  const maxUntil = Math.max(firstUntil, secondUntil);
  return {
    failedAttempts,
    lockedUntilMs: maxUntil > 0 ? maxUntil : null,
  };
}

export function evaluatePinAttempt({
  attempt,
  attemptState,
  expectedPin,
  nowMs,
}: {
  attempt: string;
  attemptState: PinAttemptState;
  expectedPin: string | null;
  nowMs: number;
}): PinEvaluationResult {
  const activeLockoutMs = getRemainingLockoutMs(attemptState, nowMs);
  if (activeLockoutMs > 0) {
    return {
      nextState: attemptState,
      ok: false,
      remainingLockoutMs: activeLockoutMs,
      throttled: true,
    };
  }

  if (isValidAppLockPin(expectedPin) && attempt === expectedPin) {
    return {
      nextState: resetPinAttemptState(),
      ok: true,
      remainingLockoutMs: 0,
      throttled: false,
    };
  }

  const nextState = recordFailedPinAttempt(attemptState, nowMs);
  const nextLockoutMs = getRemainingLockoutMs(nextState, nowMs);
  return {
    nextState,
    ok: false,
    remainingLockoutMs: nextLockoutMs,
    throttled: nextLockoutMs > 0,
  };
}

export function formatLockoutDuration(remainingMs: number): string {
  const totalSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} second${totalSeconds === 1 ? "" : "s"}`;
  }
  const minutes = Math.ceil(totalSeconds / 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export function verifySettingChangeReauth({
  attemptState,
  biometricVerified,
  expectedPin,
  nowMs,
  passwordVerified,
  reauth,
}: {
  attemptState: PinAttemptState;
  biometricVerified: boolean;
  expectedPin: string | null;
  nowMs: number;
  passwordVerified: boolean;
  reauth: AppLockReauth | undefined;
}): {
  message?: string;
  nextState: PinAttemptState;
  ok: boolean;
  remainingLockoutMs: number;
} {
  if (!reauth) {
    return {
      message: "Verify your current PIN or biometrics before changing App Lock.",
      nextState: attemptState,
      ok: false,
      remainingLockoutMs: getRemainingLockoutMs(attemptState, nowMs),
    };
  }

  if (reauth.method === "biometric") {
    return biometricVerified
      ? { nextState: attemptState, ok: true, remainingLockoutMs: 0 }
      : {
          message: "Biometric verification did not succeed.",
          nextState: attemptState,
          ok: false,
          remainingLockoutMs: getRemainingLockoutMs(attemptState, nowMs),
        };
  }

  if (reauth.method === "password") {
    return passwordVerified
      ? { nextState: attemptState, ok: true, remainingLockoutMs: 0 }
      : {
          message: "Account password verification is required.",
          nextState: attemptState,
          ok: false,
          remainingLockoutMs: getRemainingLockoutMs(attemptState, nowMs),
        };
  }

  const evaluation = evaluatePinAttempt({
    attempt: reauth.pin,
    attemptState,
    expectedPin,
    nowMs,
  });
  if (!evaluation.ok) {
    return {
      message: evaluation.throttled
        ? `Too many incorrect PIN attempts. Try again in ${formatLockoutDuration(evaluation.remainingLockoutMs)}.`
        : "Current PIN is incorrect.",
      nextState: evaluation.nextState,
      ok: false,
      remainingLockoutMs: evaluation.remainingLockoutMs,
    };
  }

  return {
    nextState: evaluation.nextState,
    ok: true,
    remainingLockoutMs: 0,
  };
}
