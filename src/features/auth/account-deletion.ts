export const ACCOUNT_DELETION_CONFIRMATION_TEXT = "DELETE";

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
