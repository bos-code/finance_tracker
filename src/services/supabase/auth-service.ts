import { BACKEND_URL } from "@/config/runtime";
import type { ApiResult } from "@/contracts/backend";
import {
  ACCOUNT_DELETION_CONFIRMATION_TEXT,
  invokeBackendDeleteAccount,
  type DeleteAccountResponse,
} from "@/features/auth/account-deletion";
import { changePasswordWithReauth } from "@/features/auth/recovery-links";
import { BackendError, toBackendError } from "@/services/backend/errors";
import { supabaseClient } from "./supabase-client";

export async function supabaseSignIn(email: string, password: string) {
  const { data, error } = await supabaseClient.auth.signInWithPassword({
    email,
    password,
  });
  
  if (error) {
    throw error;
  }
  
  return data;
}

export async function supabaseSignUp(
  email: string,
  password: string,
  metadata?: {
    country_code?: string;
    currency_code?: string;
    currency_detection_source?: "device_region" | "manual" | "system_default";
    full_name?: string;
    locale?: string;
    timezone?: string;
  },
) {
  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: metadata ? { data: metadata } : undefined,
  });

  if (error) {
    throw error;
  }

  return data;
}

export async function supabaseSignOut() {
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    throw error;
  }
}

export async function supabaseResetPassword(email: string, redirectToUrl: string) {
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: redirectToUrl
  });
  if (error) {
    throw error;
  }
}

export async function supabaseUpdateName(fullName: string) {
  const { error } = await supabaseClient.auth.updateUser({
    data: { full_name: fullName },
  });
  if (error) throw error;
}

export async function supabaseUpdateUserSettings(settings: { 
  theme?: string; 
  currency?: string; 
}) {
  const { error } = await supabaseClient.auth.updateUser({
    data: settings,
  });
  if (error) throw error;
}

export async function supabaseClearLegacyAppLockSettings() {
  const { error } = await supabaseClient.auth.updateUser({
    data: {
      app_lock_enabled: null,
      app_lock_pin: null,
    },
  });

  if (error) throw error;
}

export async function supabaseUpdatePassword(newPassword: string) {
  const { error } = await supabaseClient.auth.updateUser({
    password: newPassword,
  });
  if (error) throw error;
}

export async function supabaseGetSession() {
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function supabaseSetRecoverySession(tokens: {
  access_token: string;
  refresh_token: string;
}) {
  const { data, error } = await supabaseClient.auth.setSession(tokens);
  if (error) throw error;
  return data.session;
}

export async function supabaseExchangeRecoveryCode(code: string) {
  const { data, error } = await supabaseClient.auth.exchangeCodeForSession(code);
  if (error) throw error;
  return data.session;
}

export async function supabaseChangePasswordWithReauth({
  confirmPassword,
  currentPassword,
  email,
  newPassword,
}: {
  confirmPassword?: string;
  currentPassword: string;
  email: string;
  newPassword: string;
}) {
  return changePasswordWithReauth({
    confirmPassword,
    currentPassword,
    email,
    newPassword,
    updatePassword: supabaseUpdatePassword,
    verifyCurrentPassword: async (userEmail, password) => {
      await supabaseSignIn(userEmail, password);
    },
  });
}

export type { DeleteAccountResponse };

async function extractEdgeFunctionFailure(error: unknown): Promise<BackendError> {
  const context =
    error && typeof error === "object" && "context" in error
      ? (error as { context?: unknown }).context
      : null;

  if (
    context &&
    typeof context === "object" &&
    "json" in context &&
    typeof (context as { json?: unknown }).json === "function"
  ) {
    try {
      const payload = (await (
        context as { clone?: () => { json: () => Promise<unknown> }; json: () => Promise<unknown> }
      ).clone?.().json?.()) ?? (await (context as { json: () => Promise<unknown> }).json());

      if (
        payload &&
        typeof payload === "object" &&
        "ok" in payload &&
        payload.ok === false &&
        "error" in payload &&
        payload.error &&
        typeof payload.error === "object"
      ) {
        const errObj = payload.error as {
          code?: unknown;
          message?: unknown;
          retryable?: unknown;
        };
        if (typeof errObj.message === "string" && errObj.message.trim()) {
          return new BackendError({
            cause: error,
            code:
              typeof errObj.code === "string"
                ? (errObj.code as BackendError["code"])
                : "INTERNAL_ERROR",
            message: errObj.message,
            retryable: Boolean(errObj.retryable),
          });
        }
      }
    } catch {
      // Fall back to standard error normalization below.
    }
  }

  return toBackendError(error, "INTERNAL_ERROR");
}

export async function supabaseDeleteAccount(
  password: string,
): Promise<DeleteAccountResponse> {
  const { data: userResult, error: userError } = await supabaseClient.auth.getUser();
  if (userError || !userResult.user?.email) {
    throw new BackendError({
      cause: userError,
      code: "AUTHENTICATION_REQUIRED",
      message: "Sign in again before deleting your account.",
    });
  }

  try {
    await supabaseSignIn(userResult.user.email, password);
  } catch (error) {
    const message =
      error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message ?? "").toLowerCase()
        : "";
    if (message.includes("invalid login credentials")) {
      throw new BackendError({
        cause: error,
        code: "AUTHENTICATION_REQUIRED",
        message: "Current password is incorrect.",
      });
    }
    throw toBackendError(error, "AUTHENTICATION_REQUIRED");
  }

  if (BACKEND_URL) {
    const { data: sessionResult, error: sessionError } =
      await supabaseClient.auth.getSession();
    const accessToken = sessionResult.session?.access_token;
    if (sessionError || !accessToken) {
      throw new BackendError({
        cause: sessionError,
        code: "AUTHENTICATION_REQUIRED",
        message: "Sign in again before deleting your account.",
      });
    }

    return invokeBackendDeleteAccount({
      accessToken,
      backendUrl: BACKEND_URL,
      confirmation: ACCOUNT_DELETION_CONFIRMATION_TEXT,
      password,
    });
  }

  const { data, error } = await supabaseClient.functions.invoke<
    ApiResult<DeleteAccountResponse>
  >("delete-account", {
    body: {
      confirmation: ACCOUNT_DELETION_CONFIRMATION_TEXT,
      password,
    },
  });

  if (error) {
    throw await extractEdgeFunctionFailure(error);
  }

  if (!data) {
    throw new BackendError({
      code: "INTERNAL_ERROR",
      message: "Account deletion returned no response. Please try again.",
      retryable: true,
    });
  }

  if (!data.ok) {
    throw new BackendError({
      code: data.error.code,
      fieldErrors: data.error.field_errors,
      message: data.error.message,
      retryable: data.error.retryable,
    });
  }

  return data.data;
}
