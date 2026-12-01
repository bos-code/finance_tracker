import {
  apiFailure,
  apiSuccess,
  type ApiResult,
  type BackendErrorCode,
} from "../../../src/contracts/backend.ts";

export type DeleteAccountUser = {
  email?: string | null;
  id: string;
};

export type DeleteAccountRequest = {
  authorization: string | null;
  body: unknown;
  method: string;
  requestId?: string;
};

export type DeleteAccountResponseData = {
  deleted: true;
  deleted_storage_objects: number;
  user_id: string;
};

export type DeleteAccountResult = {
  body: ApiResult<DeleteAccountResponseData>;
  status: number;
};

export type DeleteAccountDependencies = {
  authenticateJwt: (token: string) => Promise<DeleteAccountUser | null>;
  deleteAuthUser: (userId: string) => Promise<void>;
  listUserStoragePaths: (userId: string) => Promise<string[]>;
  purgeUserDatabase: (userId: string) => Promise<Record<string, unknown>>;
  removeStoragePaths: (paths: string[]) => Promise<void>;
  verifyPassword: (email: string, password: string, userId: string) => Promise<boolean>;
};

function makeFailure(
  status: number,
  code: BackendErrorCode,
  message: string,
  requestId: string,
  retryable = false,
): DeleteAccountResult {
  return {
    body: apiFailure({ code, message, retryable }, requestId),
    status,
  };
}

function extractBearerToken(authorization: string | null): string | null {
  if (!authorization || typeof authorization !== "string") return null;
  const match = authorization.trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Pure HTTP handler for permanent account deletion.
 *
 * Security invariants:
 * - Never accepts a target user ID from the request body.
 * - Requires a valid Bearer JWT and verifies current password + "DELETE" confirmation.
 * - Removes private Storage objects before purging database rows and deleting the Auth user.
 */
export async function handleDeleteAccountRequest(
  request: DeleteAccountRequest,
  deps: DeleteAccountDependencies,
): Promise<DeleteAccountResult> {
  const requestId = request.requestId ?? crypto.randomUUID();

  if (request.method.toUpperCase() !== "POST") {
    return makeFailure(
      405,
      "VALIDATION_FAILED",
      "Only POST requests are allowed.",
      requestId,
    );
  }

  const token = extractBearerToken(request.authorization);
  if (!token) {
    return makeFailure(
      401,
      "AUTHENTICATION_REQUIRED",
      "Authentication required.",
      requestId,
    );
  }

  let user: DeleteAccountUser | null = null;
  try {
    user = await deps.authenticateJwt(token);
  } catch {
    return makeFailure(
      401,
      "AUTHENTICATION_REQUIRED",
      "Could not verify your session. Please sign in again.",
      requestId,
    );
  }

  if (!user || !user.id) {
    return makeFailure(
      401,
      "AUTHENTICATION_REQUIRED",
      "Session expired or invalid. Please sign in again.",
      requestId,
    );
  }

  const body = isPlainObject(request.body) ? request.body : {};
  if ("user_id" in body || "userId" in body || "owner_user_id" in body) {
    return makeFailure(
      403,
      "PERMISSION_DENIED",
      "Target user cannot be specified in the request body.",
      requestId,
    );
  }

  if (body.confirmation !== "DELETE") {
    return makeFailure(
      400,
      "VALIDATION_FAILED",
      'Type "DELETE" to confirm permanent account deletion.',
      requestId,
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return makeFailure(
      400,
      "VALIDATION_FAILED",
      "Enter your current password to delete your account.",
      requestId,
    );
  }

  const email = typeof user.email === "string" ? user.email.trim() : "";
  if (!email) {
    return makeFailure(
      400,
      "VALIDATION_FAILED",
      "Account email is required to verify your password.",
      requestId,
    );
  }

  let passwordValid = false;
  try {
    passwordValid = await deps.verifyPassword(email, password, user.id);
  } catch {
    return makeFailure(
      500,
      "INTERNAL_ERROR",
      "Could not verify your password right now. Please try again.",
      requestId,
      true,
    );
  }

  if (!passwordValid) {
    return makeFailure(
      401,
      "AUTHENTICATION_REQUIRED",
      "Current password is incorrect.",
      requestId,
    );
  }

  let ownedPaths: string[] = [];
  try {
    const rawPaths = await deps.listUserStoragePaths(user.id);
    const prefix = `${user.id}/`;
    ownedPaths = [...new Set(rawPaths.filter((path) => path.startsWith(prefix)))];
    if (ownedPaths.length > 0) {
      await deps.removeStoragePaths(ownedPaths);
    }
  } catch {
    return makeFailure(
      500,
      "ATTACHMENT_DELETE_FAILED",
      "Could not remove all private receipt files. Your account was kept intact; please try again.",
      requestId,
      true,
    );
  }

  try {
    await deps.purgeUserDatabase(user.id);
  } catch {
    return makeFailure(
      500,
      "INTERNAL_ERROR",
      "Could not delete account records. Please try again.",
      requestId,
      true,
    );
  }

  try {
    await deps.deleteAuthUser(user.id);
  } catch {
    return makeFailure(
      500,
      "INTERNAL_ERROR",
      "Could not remove your authentication record. Please try again or contact support.",
      requestId,
      true,
    );
  }

  return {
    body: apiSuccess(
      {
        deleted: true,
        deleted_storage_objects: ownedPaths.length,
        user_id: user.id,
      },
      requestId,
    ),
    status: 200,
  };
}
