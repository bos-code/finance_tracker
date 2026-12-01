import { isStrongPassword } from "../../utils/validators.ts";

export type ParsedRecoveryDeepLink =
  | {
      accessToken: string;
      expiresIn: number | null;
      kind: "tokens";
      refreshToken: string;
      tokenType: string | null;
    }
  | {
      code: string;
      kind: "code";
    }
  | {
      error: string | null;
      errorCode: string | null;
      errorDescription: string | null;
      isExpired: boolean;
      kind: "error";
      message: string;
    }
  | {
      kind: "none";
    };

export type RecoveryRouteParams = {
  access_token?: string | string[];
  code?: string | string[];
  email?: string | string[];
  error?: string | string[];
  error_code?: string | string[];
  error_description?: string | string[];
  expires_in?: string | string[];
  refresh_token?: string | string[];
  token_type?: string | string[];
  type?: string | string[];
};

export type RecoverySessionEstablishmentResult =
  | {
      mode: "tokens" | "code";
      status: "established";
    }
  | {
      errorCode: string | null;
      isExpired: boolean;
      message: string;
      status: "expired_or_invalid";
    }
  | {
      message: string;
      status: "network_error";
    }
  | {
      status: "ignored";
    };

export type ChangePasswordWithReauthInput = {
  confirmPassword?: string;
  currentPassword: string;
  email: string;
  newPassword: string;
  updatePassword: (newPassword: string) => Promise<void>;
  verifyCurrentPassword: (email: string, currentPassword: string) => Promise<void>;
};

const consumedRecoveryUrls = new Set<string>();

function readSingleParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    const trimmed = value[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function getErrorDetails(error: unknown): {
  code: string;
  message: string;
  status: number;
} {
  if (!error) return { code: "", message: "", status: 0 };
  if (typeof error === "string") {
    return { code: "", message: error, status: 0 };
  }
  if (typeof error === "object") {
    const candidate = error as {
      code?: unknown;
      error_description?: unknown;
      message?: unknown;
      status?: unknown;
    };
    return {
      code: String(candidate.code ?? "").trim(),
      message: String(
        candidate.message ?? candidate.error_description ?? "",
      ).trim(),
      status: Number(candidate.status ?? 0),
    };
  }
  return { code: "", message: "", status: 0 };
}

function isNetworkFailure(error: unknown): boolean {
  const { message } = getErrorDetails(error);
  const lower = message.toLowerCase();
  return (
    lower.includes("network request failed") ||
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("timed out") ||
    lower.includes("timeout")
  );
}

function isInvalidCredentialsError(error: unknown): boolean {
  const { code, message } = getErrorDetails(error);
  const lowerCode = code.toLowerCase();
  const lowerMsg = message.toLowerCase();
  return (
    lowerCode.includes("invalid_credentials") ||
    lowerMsg.includes("invalid login credentials") ||
    lowerMsg.includes("invalid credentials") ||
    lowerMsg.includes("wrong password") ||
    lowerMsg.includes("incorrect password")
  );
}

function isRecoveryRoutePath(beforeQueryAndHash: string): boolean {
  return /(?:^|\/)update-password\/?$/i.test(beforeQueryAndHash.trim());
}

function parseParamsFromSegments(
  queryParams: URLSearchParams,
  hashParams: URLSearchParams,
  isUpdatePasswordTarget: boolean,
): ParsedRecoveryDeepLink {
  const getParam = (key: string): string | null => {
    const hashValue = hashParams.get(key);
    if (hashValue !== null && hashValue.trim().length > 0) {
      return hashValue.trim();
    }
    const queryValue = queryParams.get(key);
    if (queryValue !== null && queryValue.trim().length > 0) {
      return queryValue.trim();
    }
    return null;
  };

  const error = getParam("error");
  const errorCode = getParam("error_code");
  const errorDescription = getParam("error_description");
  if (error || errorCode || errorDescription) {
    const expiredHint = `${errorCode ?? ""} ${errorDescription ?? ""} ${error ?? ""}`.toLowerCase();
    const isExpired =
      errorCode?.toLowerCase() === "otp_expired" ||
      expiredHint.includes("expired") ||
      expiredHint.includes("invalid or has expired");
    const message = isExpired
      ? "This password reset link has expired or was already used. Request a new reset link."
      : errorDescription ||
        "This password reset link could not be verified. Request a new reset link.";

    return {
      error,
      errorCode,
      errorDescription,
      isExpired,
      kind: "error",
      message,
    };
  }

  const linkType = getParam("type");
  if (linkType && linkType.toLowerCase() !== "recovery") {
    return { kind: "none" };
  }

  const code = queryParams.get("code")?.trim() || hashParams.get("code")?.trim() || null;
  if (code) {
    return {
      code,
      kind: "code",
    };
  }

  const accessToken = getParam("access_token");
  const refreshToken = getParam("refresh_token");
  if (accessToken || refreshToken) {
    if (!linkType && !isUpdatePasswordTarget) {
      return { kind: "none" };
    }
    if (!accessToken || !refreshToken) {
      return {
        error: "invalid_recovery_link",
        errorCode: "missing_tokens",
        errorDescription: "Recovery tokens are incomplete.",
        isExpired: false,
        kind: "error",
        message:
          "This password reset link is incomplete or invalid. Request a new reset link.",
      };
    }

    const rawExpiresIn = getParam("expires_in");
    const parsedExpiresIn =
      rawExpiresIn !== null && Number.isFinite(Number(rawExpiresIn))
        ? Number(rawExpiresIn)
        : null;

    return {
      accessToken,
      expiresIn: parsedExpiresIn,
      kind: "tokens",
      refreshToken,
      tokenType: getParam("token_type"),
    };
  }

  return { kind: "none" };
}

export function parseRecoveryDeepLink(
  rawUrl: string | null | undefined,
): ParsedRecoveryDeepLink {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { kind: "none" };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { kind: "none" };
  }

  const hashIndex = trimmed.indexOf("#");
  const beforeHash = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex);
  const hashSegment = hashIndex === -1 ? "" : trimmed.slice(hashIndex + 1);

  const queryIndex = beforeHash.indexOf("?");
  const baseSegment = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const querySegment = queryIndex === -1 ? "" : beforeHash.slice(queryIndex + 1);

  return parseParamsFromSegments(
    new URLSearchParams(querySegment),
    new URLSearchParams(hashSegment),
    isRecoveryRoutePath(baseSegment),
  );
}

export function parseRecoveryRouteParams(
  params: RecoveryRouteParams | undefined,
): ParsedRecoveryDeepLink {
  if (!params) return { kind: "none" };

  const queryParams = new URLSearchParams();
  const keys: (keyof RecoveryRouteParams)[] = [
    "access_token",
    "code",
    "error",
    "error_code",
    "error_description",
    "expires_in",
    "refresh_token",
    "token_type",
    "type",
  ];

  for (const key of keys) {
    const value = readSingleParam(params[key]);
    if (value !== null) {
      queryParams.set(key, value);
    }
  }

  return parseParamsFromSegments(queryParams, new URLSearchParams(), true);
}

export function isExpiredOrInvalidRecoveryError(error: unknown): boolean {
  const { code, message, status } = getErrorDetails(error);
  const combined = `${code} ${message}`.toLowerCase();
  return (
    combined.includes("expired") ||
    combined.includes("otp_expired") ||
    combined.includes("invalid") ||
    combined.includes("auth session missing") ||
    combined.includes("session_not_found") ||
    combined.includes("bad_jwt") ||
    combined.includes("flow_state_not_found") ||
    combined.includes("code verifier") ||
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 422
  );
}

export function markRecoveryUrlConsumed(url: string) {
  const normalized = url.trim();
  if (normalized) {
    consumedRecoveryUrls.add(normalized);
  }
}

export function isRecoveryUrlConsumed(url: string): boolean {
  return consumedRecoveryUrls.has(url.trim());
}

export async function establishRecoverySessionFromUrl({
  exchangeCodeForSession,
  parsedLink,
  setSession,
  url,
}: {
  exchangeCodeForSession: (code: string) => Promise<unknown>;
  parsedLink?: ParsedRecoveryDeepLink;
  setSession: (tokens: { access_token: string; refresh_token: string }) => Promise<unknown>;
  url?: string | null;
}): Promise<RecoverySessionEstablishmentResult> {
  const parsed = parsedLink ?? parseRecoveryDeepLink(url);

  if (parsed.kind === "none") {
    return { status: "ignored" };
  }

  if (parsed.kind === "error") {
    return {
      errorCode: parsed.errorCode,
      isExpired: parsed.isExpired,
      message: parsed.message,
      status: "expired_or_invalid",
    };
  }

  try {
    if (parsed.kind === "tokens") {
      await setSession({
        access_token: parsed.accessToken,
        refresh_token: parsed.refreshToken,
      });
      if (url) markRecoveryUrlConsumed(url);
      return { mode: "tokens", status: "established" };
    }

    await exchangeCodeForSession(parsed.code);
    if (url) markRecoveryUrlConsumed(url);
    return { mode: "code", status: "established" };
  } catch (error) {
    if (isNetworkFailure(error)) {
      return {
        message: "Could not verify the reset link. Check your connection and try again.",
        status: "network_error",
      };
    }

    const { code, message } = getErrorDetails(error);
    const expired = isExpiredOrInvalidRecoveryError(error);
    return {
      errorCode: code || null,
      isExpired: expired,
      message: expired
        ? "This password reset link has expired or was already used. Request a new reset link."
        : message || "This password reset link is invalid. Request a new reset link.",
      status: "expired_or_invalid",
    };
  }
}

export async function changePasswordWithReauth({
  confirmPassword,
  currentPassword,
  email,
  newPassword,
  updatePassword,
  verifyCurrentPassword,
}: ChangePasswordWithReauthInput): Promise<void> {
  const normalizedEmail = email.trim();
  if (!normalizedEmail) {
    throw new Error("Account email is required to verify your current password.");
  }

  if (!currentPassword) {
    throw new Error("Enter your current password.");
  }

  if (!isStrongPassword(newPassword)) {
    throw new Error("New password must be at least 8 characters.");
  }

  if (confirmPassword !== undefined && newPassword !== confirmPassword) {
    throw new Error("New password and confirmation do not match.");
  }

  if (newPassword === currentPassword) {
    throw new Error(
      "Choose a new password that is different from your current password.",
    );
  }

  try {
    await verifyCurrentPassword(normalizedEmail, currentPassword);
  } catch (error) {
    if (isInvalidCredentialsError(error)) {
      throw new Error("Current password is incorrect.");
    }
    throw error instanceof Error
      ? error
      : new Error("Could not verify your current password. Try again.");
  }

  await updatePassword(newPassword);
}
