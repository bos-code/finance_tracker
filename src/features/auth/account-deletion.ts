import type { ApiResult } from "@/contracts/backend";
import { BackendError, toBackendError } from "../../services/backend/errors.ts";

export const ACCOUNT_DELETION_CONFIRMATION_TEXT = "DELETE";

export type DeleteAccountResponse = {
  deleted: true;
  deleted_storage_objects: number;
  user_id: string;
};

export type DeleteAccountViaBackendInput = {
  accessToken: string;
  backendUrl: string;
  confirmation?: string;
  fetchImpl?: typeof fetch;
  password: string;
};

export function buildDeleteAccountTargetUrl(backendUrl: string): string {
  const normalized = backendUrl.trim().replace(/\/+$/, "");
  if (!normalized) {
    throw new BackendError({
      code: "BACKEND_NOT_READY",
      message: "Backend URL is not configured.",
    });
  }
  return `${normalized}/account/delete`;
}

export async function deleteAccountViaBackend({
  accessToken,
  backendUrl,
  confirmation = ACCOUNT_DELETION_CONFIRMATION_TEXT,
  fetchImpl = fetch,
  password,
}: DeleteAccountViaBackendInput): Promise<DeleteAccountResponse> {
  const token = accessToken.trim();
  if (!token) {
    throw new BackendError({
      code: "AUTHENTICATION_REQUIRED",
      message: "Sign in again before deleting your account.",
    });
  }

  const targetUrl = buildDeleteAccountTargetUrl(backendUrl);

  let response: Response;
  try {
    response = await fetchImpl(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        confirmation,
        password,
      }),
    });
  } catch (error) {
    const normalized = toBackendError(error, "NETWORK_UNAVAILABLE");
    if (normalized.code === "NETWORK_UNAVAILABLE" && !normalized.retryable) {
      throw new BackendError({
        cause: error,
        code: "NETWORK_UNAVAILABLE",
        retryable: true,
      });
    }
    throw normalized;
  }

  let payload: ApiResult<DeleteAccountResponse> | null = null;
  try {
    payload = (await response.json()) as ApiResult<DeleteAccountResponse>;
  } catch {
    payload = null;
  }

  if (payload && typeof payload === "object" && "ok" in payload) {
    if (
      payload.ok === false &&
      payload.error &&
      typeof payload.error === "object"
    ) {
      throw new BackendError({
        code: payload.error.code ?? "INTERNAL_ERROR",
        fieldErrors: payload.error.field_errors,
        message: payload.error.message,
        retryable: Boolean(payload.error.retryable),
      });
    }

    if (response.ok && payload.ok === true && payload.data) {
      return payload.data;
    }
  }

  if (!response.ok) {
    throw toBackendError(
      {
        message: `HTTP ${response.status}`,
        status: response.status,
      },
      "INTERNAL_ERROR",
    );
  }

  throw new BackendError({
    code: "INTERNAL_ERROR",
    message: "Account deletion returned no response. Please try again.",
    retryable: true,
  });
}

export const invokeBackendDeleteAccount = deleteAccountViaBackend;

export type DeleteAccountWithReauthInput = {
  email: string;
  invokeDeleteAccount: (password: string) => Promise<void>;
  password: string;
  signOut: () => Promise<void>;
  verifyCurrentPassword: (email: string, password: string) => Promise<void>;
  wipeLocalData: () => Promise<void>;
};

function isInvalidCredentialsError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return typeof error === "string" && error.toLowerCase().includes("invalid login credentials");
  }
  const candidate = error as { code?: unknown; message?: unknown };
  const code = String(candidate.code ?? "").toLowerCase();
  const message = String(candidate.message ?? "").toLowerCase();
  return (
    code.includes("invalid_credentials") ||
    message.includes("invalid login credentials") ||
    message.includes("invalid credentials") ||
    message.includes("incorrect password") ||
    message.includes("wrong password")
  );
}

/**
 * Re-authenticates the user, invokes server-side account deletion, and only
 * wipes device-local data and signs out once the server deletion succeeds.
 */
export async function deleteAccountWithReauth({
  email,
  invokeDeleteAccount,
  password,
  signOut,
  verifyCurrentPassword,
  wipeLocalData,
}: DeleteAccountWithReauthInput): Promise<void> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail) {
    throw new Error("Account email is required to verify your identity.");
  }

  if (!password) {
    throw new Error("Enter your current password to delete your account.");
  }

  try {
    await verifyCurrentPassword(normalizedEmail, password);
  } catch (error) {
    if (isInvalidCredentialsError(error)) {
      throw new Error("Current password is incorrect.");
    }
    throw error instanceof Error
      ? error
      : new Error("Could not verify your current password. Try again.");
  }

  await invokeDeleteAccount(password);
  await wipeLocalData();
  await signOut();
}

/**
 * Returns true only for AsyncStorage keys scoped to the specified userId so
 * deleting one account never touches another user's offline queue or global settings.
 */
export function isUserScopedStorageKey(key: string, userId: string): boolean {
  const trimmedId = userId.trim();
  if (!trimmedId) return false;
  const isAppKey =
    key.startsWith("@finance-tracker/") || key.startsWith("@finance_tracker_");
  if (!isAppKey) return false;
  return (
    key.includes(`/${trimmedId}/`) ||
    key.endsWith(`/${trimmedId}`) ||
    key.endsWith(`_${trimmedId}`)
  );
}
