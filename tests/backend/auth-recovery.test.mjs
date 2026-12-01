import assert from "node:assert/strict";
import test from "node:test";
import {
  changePasswordWithReauth,
  establishRecoverySessionFromUrl,
  parseRecoveryDeepLink,
} from "../../src/features/auth/recovery-links.ts";

test("parseRecoveryDeepLink parses cold and warm Supabase recovery token fragments", () => {
  const coldUrl =
    "financetracker://update-password#access_token=acc_123&expires_in=3600&refresh_token=ref_456&token_type=bearer&type=recovery";
  assert.deepEqual(parseRecoveryDeepLink(coldUrl), {
    accessToken: "acc_123",
    expiresIn: 3600,
    kind: "tokens",
    refreshToken: "ref_456",
    tokenType: "bearer",
  });

  const warmUrl =
    "exp://192.168.1.10:8081/--/update-password?access_token=acc_warm&refresh_token=ref_warm&type=recovery";
  assert.deepEqual(parseRecoveryDeepLink(warmUrl), {
    accessToken: "acc_warm",
    expiresIn: null,
    kind: "tokens",
    refreshToken: "ref_warm",
    tokenType: null,
  });
});

test("parseRecoveryDeepLink parses PKCE recovery code URLs and ignores non-recovery links", () => {
  assert.deepEqual(
    parseRecoveryDeepLink("financetracker://update-password?code=pkce_abc_123"),
    {
      code: "pkce_abc_123",
      kind: "code",
    },
  );

  assert.deepEqual(parseRecoveryDeepLink(null), { kind: "none" });
  assert.deepEqual(parseRecoveryDeepLink("financetracker://home"), { kind: "none" });
  assert.deepEqual(
    parseRecoveryDeepLink(
      "financetracker://auth#access_token=acc_1&refresh_token=ref_1&type=signup",
    ),
    { kind: "none" },
  );
});

test("parseRecoveryDeepLink parses expired and access_denied recovery error fragments", () => {
  const expiredUrl =
    "financetracker://update-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
  const parsed = parseRecoveryDeepLink(expiredUrl);

  assert.equal(parsed.kind, "error");
  assert.equal(parsed.error, "access_denied");
  assert.equal(parsed.errorCode, "otp_expired");
  assert.equal(parsed.errorDescription, "Email link is invalid or has expired");
  assert.equal(parsed.isExpired, true);
  assert.match(parsed.message, /expired/i);

  const genericErrorUrl =
    "financetracker://update-password?error=server_error&error_description=Unable%20to%20verify";
  const genericParsed = parseRecoveryDeepLink(genericErrorUrl);
  assert.equal(genericParsed.kind, "error");
  assert.equal(genericParsed.isExpired, false);
  assert.equal(genericParsed.errorDescription, "Unable to verify");
});

test("establishRecoverySessionFromUrl establishes tokens/PKCE sessions and surfaces expired links cleanly", async () => {
  const calls = [];
  const tokenResult = await establishRecoverySessionFromUrl({
    exchangeCodeForSession: async (code) => {
      calls.push(["code", code]);
    },
    setSession: async (tokens) => {
      calls.push(["tokens", tokens]);
    },
    url: "financetracker://update-password#access_token=a1&refresh_token=r1&type=recovery",
  });
  assert.deepEqual(tokenResult, { mode: "tokens", status: "established" });
  assert.deepEqual(calls, [
    ["tokens", { access_token: "a1", refresh_token: "r1" }],
  ]);

  const pkceResult = await establishRecoverySessionFromUrl({
    exchangeCodeForSession: async (code) => {
      calls.push(["code", code]);
    },
    setSession: async () => {},
    url: "financetracker://update-password?code=pkce_99",
  });
  assert.deepEqual(pkceResult, { mode: "code", status: "established" });
  assert.equal(calls[1][0], "code");
  assert.equal(calls[1][1], "pkce_99");

  const expiredResult = await establishRecoverySessionFromUrl({
    exchangeCodeForSession: async () => {
      throw new Error("AuthApiError: Email link is invalid or has expired");
    },
    setSession: async () => {},
    url: "financetracker://update-password?code=expired_code",
  });
  assert.equal(expiredResult.status, "expired_or_invalid");
  assert.equal(expiredResult.isExpired, true);
});

test("changePasswordWithReauth requires valid current password before calling updatePassword", async () => {
  const order = [];
  let mutatedPassword = null;

  await changePasswordWithReauth({
    confirmPassword: "NewStrongPassword!1",
    currentPassword: "CurrentPassword123",
    email: "  user@example.com ",
    newPassword: "NewStrongPassword!1",
    updatePassword: async (password) => {
      order.push("update");
      mutatedPassword = password;
    },
    verifyCurrentPassword: async (email, currentPassword) => {
      order.push(["verify", email, currentPassword]);
    },
  });

  assert.deepEqual(order, [
    ["verify", "user@example.com", "CurrentPassword123"],
    "update",
  ]);
  assert.equal(mutatedPassword, "NewStrongPassword!1");
});

test("changePasswordWithReauth rejects wrong current password without mutating password", async () => {
  let updateCalled = false;

  await assert.rejects(
    () =>
      changePasswordWithReauth({
        confirmPassword: "NewStrongPassword!1",
        currentPassword: "WrongPassword",
        email: "user@example.com",
        newPassword: "NewStrongPassword!1",
        updatePassword: async () => {
          updateCalled = true;
        },
        verifyCurrentPassword: async () => {
          throw new Error("Invalid login credentials");
        },
      }),
    /current password is incorrect/i,
  );

  assert.equal(updateCalled, false);
});

test("changePasswordWithReauth validates non-empty current password, strong new password, and confirmation match", async () => {
  let verifyCalled = false;
  let updateCalled = false;

  const verifyCurrentPassword = async () => {
    verifyCalled = true;
  };
  const updatePassword = async () => {
    updateCalled = true;
  };

  await assert.rejects(
    () =>
      changePasswordWithReauth({
        confirmPassword: "NewStrongPassword!1",
        currentPassword: "",
        email: "user@example.com",
        newPassword: "NewStrongPassword!1",
        updatePassword,
        verifyCurrentPassword,
      }),
    /current password/i,
  );

  await assert.rejects(
    () =>
      changePasswordWithReauth({
        confirmPassword: "short",
        currentPassword: "OldPassword123",
        email: "user@example.com",
        newPassword: "short",
        updatePassword,
        verifyCurrentPassword,
      }),
    /at least 8 characters/i,
  );

  await assert.rejects(
    () =>
      changePasswordWithReauth({
        confirmPassword: "MismatchPassword123",
        currentPassword: "OldPassword123",
        email: "user@example.com",
        newPassword: "NewStrongPassword!1",
        updatePassword,
        verifyCurrentPassword,
      }),
    /do not match/i,
  );

  await assert.rejects(
    () =>
      changePasswordWithReauth({
        confirmPassword: "OldPassword123",
        currentPassword: "OldPassword123",
        email: "user@example.com",
        newPassword: "OldPassword123",
        updatePassword,
        verifyCurrentPassword,
      }),
    /differ|different/i,
  );

  assert.equal(verifyCalled, false);
  assert.equal(updateCalled, false);
});
