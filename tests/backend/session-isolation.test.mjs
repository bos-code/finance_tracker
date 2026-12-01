import assert from "node:assert/strict";
import test from "node:test";

import {
  createSessionEpochTracker,
  isAuthExpiredError,
  resolveSignOutPlan,
  shouldClearSessionCache,
} from "../../src/features/auth/session-guard.ts";

test("createSessionEpochTracker invalidates stale responses across login, switch, and logout", async () => {
  const tracker = createSessionEpochTracker();
  const initialEpoch = tracker.current();
  assert.equal(tracker.isActive(initialEpoch, "user-1"), false);

  const epochA = tracker.advance("user-1");
  assert.equal(tracker.isCurrentEpoch(epochA), true);
  assert.equal(tracker.isActive(epochA, "user-1"), true);
  assert.equal(tracker.isActive(initialEpoch, "user-1"), false);

  // Simulate an async request started during user-1's epoch resolving after switch to user-2.
  const applied = [];
  const slowUserARequest = new Promise((resolve) => {
    setTimeout(() => {
      if (tracker.isActive(epochA, "user-1")) {
        applied.push("user-1-late");
      }
      resolve(null);
    }, 15);
  });

  const epochB = tracker.advance("user-2");
  assert.equal(tracker.isActive(epochA, "user-1"), false);
  assert.equal(tracker.isActive(epochB, "user-2"), true);
  assert.equal(tracker.isActive(epochB, "user-1"), false);
  assert.equal(tracker.isCurrentEpoch(epochA), false);

  if (tracker.isActive(epochB, "user-2")) {
    applied.push("user-2-current");
  }

  await slowUserARequest;
  assert.deepEqual(applied, ["user-2-current"]);

  // Logout clears active session and invalidates epochB.
  const loggedOutEpoch = tracker.advance(null);
  assert.equal(tracker.isActive(epochB, "user-2"), false);
  assert.equal(tracker.isCurrentEpoch(loggedOutEpoch), true);
  assert.equal(tracker.currentUserId(), null);
});

test("isAuthExpiredError detects 401/403 and invalid refresh tokens without flagging offline network errors", () => {
  assert.equal(isAuthExpiredError({ status: 401, message: "Unauthorized" }), true);
  assert.equal(isAuthExpiredError({ status: "403", message: "Forbidden" }), true);
  assert.equal(isAuthExpiredError({ code: "PGRST301", message: "JWT expired" }), true);
  assert.equal(
    isAuthExpiredError({ code: "refresh_token_not_found", message: "Invalid Refresh Token: Refresh Token Not Found" }),
    true,
  );
  assert.equal(
    isAuthExpiredError({ code: "invalid_grant", message: "Invalid grant" }),
    true,
  );
  assert.equal(
    isAuthExpiredError({ name: "AuthSessionMissingError", message: "Auth session missing!" }),
    true,
  );
  assert.equal(
    isAuthExpiredError({ code: "AUTHENTICATION_REQUIRED", message: "Please sign in" }),
    true,
  );
  assert.equal(
    isAuthExpiredError({ cause: { status: 401 }, message: "Wrapped auth failure" }),
    true,
  );

  // Offline / transient failures must NOT clear a locally restored offline session.
  assert.equal(isAuthExpiredError(new Error("Network request failed")), false);
  assert.equal(isAuthExpiredError({ status: 0, message: "Failed to fetch" }), false);
  assert.equal(isAuthExpiredError({ status: 503, message: "Service Unavailable" }), false);
  assert.equal(isAuthExpiredError(null), false);
});

test("resolveSignOutPlan warns when pending ops exist and preserves per-user queue on sign-out", () => {
  assert.deepEqual(resolveSignOutPlan({ pendingCount: 3, acknowledged: false }), {
    proceed: false,
    requireWarning: true,
    retainUserQueue: true,
  });

  assert.deepEqual(resolveSignOutPlan({ pendingCount: 3, acknowledged: true }), {
    proceed: true,
    requireWarning: false,
    retainUserQueue: true,
  });

  assert.deepEqual(resolveSignOutPlan({ pendingCount: 0, acknowledged: false }), {
    proceed: true,
    requireWarning: false,
    retainUserQueue: true,
  });

  assert.deepEqual(resolveSignOutPlan({ pendingCount: -2, acknowledged: false }), {
    proceed: true,
    requireWarning: false,
    retainUserQueue: true,
  });
});

test("shouldClearSessionCache flags account switches and sign-outs", () => {
  assert.equal(shouldClearSessionCache("user-1", "user-2"), true);
  assert.equal(shouldClearSessionCache("user-1", null), true);
  assert.equal(shouldClearSessionCache("user-1", "user-1"), false);
  assert.equal(shouldClearSessionCache(null, "user-1"), false);
  assert.equal(shouldClearSessionCache(null, null), false);
});
