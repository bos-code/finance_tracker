import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_LOCKOUT_MS,
  MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
  evaluatePinAttempt,
  getRemainingLockoutMs,
  parsePinAttemptState,
  recordFailedPinAttempt,
  resolveAppLockBootstrapState,
  serializePinAttemptState,
  verifySettingChangeReauth,
} from "../../src/features/security/app-lock-policy.ts";

test("fail-closed bootstrap keeps app locked and never erases settings on SecureStore errors", () => {
  const storageError = resolveAppLockBootstrapState({
    currentUserId: "user-1",
    legacyPin: null,
    ownerUserId: "user-1",
    securePin: null,
    storageStatus: "error",
    storedEnabled: true,
  });
  assert.equal(storageError.mustStayLocked, true);
  assert.equal(storageError.failClosedReason, "storage_error");
  assert.equal(storageError.shouldEraseLockSettings, false);

  const unavailable = resolveAppLockBootstrapState({
    currentUserId: "user-1",
    legacyPin: null,
    ownerUserId: "user-1",
    securePin: null,
    storageStatus: "unavailable",
    storedEnabled: true,
  });
  assert.equal(unavailable.mustStayLocked, true);
  assert.equal(unavailable.failClosedReason, "storage_unavailable");
  assert.equal(unavailable.shouldEraseLockSettings, false);

  const corrupt = resolveAppLockBootstrapState({
    currentUserId: "user-1",
    legacyPin: null,
    ownerUserId: "user-1",
    securePin: "bad-pin",
    storageStatus: "ok",
    storedEnabled: true,
  });
  assert.equal(corrupt.mustStayLocked, true);
  assert.equal(corrupt.failClosedReason, "corrupt_pin");
  assert.equal(corrupt.shouldEraseLockSettings, false);
});

test("recovery bootstrap clears failClosedReason once SecureStore succeeds with a valid PIN", () => {
  const recovered = resolveAppLockBootstrapState({
    currentUserId: "user-1",
    legacyPin: null,
    ownerUserId: "user-1",
    securePin: "2580",
    storageStatus: "ok",
    storedEnabled: true,
  });
  assert.equal(recovered.enabled, true);
  assert.equal(recovered.mustStayLocked, true);
  assert.equal(recovered.failClosedReason, null);
});

test("other user's stored lock does not lock or wipe when switching accounts", () => {
  const otherUser = resolveAppLockBootstrapState({
    currentUserId: "user-2",
    legacyPin: null,
    ownerUserId: "user-1",
    securePin: null,
    storageStatus: "ok",
    storedEnabled: true,
  });
  assert.equal(otherUser.enabled, false);
  assert.equal(otherUser.mustStayLocked, false);
  assert.equal(otherUser.failClosedReason, null);
  assert.equal(otherUser.shouldEraseLockSettings, false);
});

test("PIN attempt throttle persists increasing cooldown across restarts and rejects even correct PIN during lockout", () => {
  let state = parsePinAttemptState(null);
  let now = 1_700_000_000_000;

  for (let i = 1; i < MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT; i += 1) {
    state = recordFailedPinAttempt(state, now);
    assert.equal(state.failedAttempts, i);
    assert.equal(getRemainingLockoutMs(state, now), 0);
    now += 1_000;
  }

  // 5th failure activates 30s cooldown
  const firstLockout = evaluatePinAttempt({
    attempt: "0000",
    attemptState: state,
    expectedPin: "2580",
    nowMs: now,
  });
  assert.equal(firstLockout.ok, false);
  assert.equal(firstLockout.throttled, true);
  assert.equal(firstLockout.remainingLockoutMs, 30_000);

  // Persist and restore after simulated app restart 10s later
  const persisted = serializePinAttemptState(firstLockout.nextState);
  const restored = parsePinAttemptState(persisted);
  assert.equal(getRemainingLockoutMs(restored, now + 10_000), 20_000);

  // Even entering the RIGHT PIN during lockout must stay blocked
  const blockedCorrect = evaluatePinAttempt({
    attempt: "2580",
    attemptState: restored,
    expectedPin: "2580",
    nowMs: now + 10_000,
  });
  assert.equal(blockedCorrect.ok, false);
  assert.equal(blockedCorrect.throttled, true);
  assert.equal(blockedCorrect.remainingLockoutMs, 20_000);

  // After 30s passes, another failure doubles to 60s; then 120s, 300s, capped at 900s
  const fail6 = evaluatePinAttempt({
    attempt: "1111",
    attemptState: restored,
    expectedPin: "2580",
    nowMs: now + 30_000,
  });
  assert.equal(fail6.remainingLockoutMs, 60_000);

  let escalated = fail6.nextState;
  let t = now + 30_000;
  for (const expectedMs of [120_000, 300_000, 900_000, MAX_LOCKOUT_MS]) {
    t += escalated.lockedUntilMs ? escalated.lockedUntilMs - t : 0;
    const res = evaluatePinAttempt({
      attempt: "1111",
      attemptState: escalated,
      expectedPin: "2580",
      nowMs: t,
    });
    assert.equal(res.remainingLockoutMs, expectedMs);
    escalated = res.nextState;
  }

  // Once cooldown expires, valid PIN unlocks and resets attempts
  const unlocked = evaluatePinAttempt({
    attempt: "2580",
    attemptState: escalated,
    expectedPin: "2580",
    nowMs: t + MAX_LOCKOUT_MS,
  });
  assert.equal(unlocked.ok, true);
  assert.equal(unlocked.nextState.failedAttempts, 0);
  assert.equal(unlocked.nextState.lockedUntilMs, null);
});

test("malformed persisted attempt state parses safely without throwing", () => {
  assert.deepEqual(parsePinAttemptState("not-json{"), {
    failedAttempts: 0,
    lockedUntilMs: null,
  });
  assert.deepEqual(parsePinAttemptState('{"failedAttempts":-3,"lockedUntilMs":"bad"}'), {
    failedAttempts: 0,
    lockedUntilMs: null,
  });
});

test("changing PIN, disabling lock, or weakening biometrics requires verified re-authentication", () => {
  const attemptState = parsePinAttemptState(null);
  const now = 1_700_000_000_000;

  assert.equal(
    verifySettingChangeReauth({
      attemptState,
      biometricVerified: false,
      expectedPin: "2580",
      nowMs: now,
      passwordVerified: false,
      reauth: undefined,
    }).ok,
    false,
  );

  assert.equal(
    verifySettingChangeReauth({
      attemptState,
      biometricVerified: false,
      expectedPin: "2580",
      nowMs: now,
      passwordVerified: false,
      reauth: { method: "pin", pin: "9999" },
    }).ok,
    false,
  );

  assert.equal(
    verifySettingChangeReauth({
      attemptState,
      biometricVerified: false,
      expectedPin: "2580",
      nowMs: now,
      passwordVerified: false,
      reauth: { method: "pin", pin: "2580" },
    }).ok,
    true,
  );

  assert.equal(
    verifySettingChangeReauth({
      attemptState,
      biometricVerified: true,
      expectedPin: null,
      nowMs: now,
      passwordVerified: false,
      reauth: { method: "biometric" },
    }).ok,
    true,
  );

  assert.equal(
    verifySettingChangeReauth({
      attemptState,
      biometricVerified: false,
      expectedPin: null,
      nowMs: now,
      passwordVerified: true,
      reauth: { method: "password", password: "secret" },
    }).ok,
    true,
  );
});
