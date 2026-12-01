export type SessionEpochTracker = {
  advance: (nextUserId: string | null) => number;
  current: () => number;
  currentUserId: () => string | null;
  isActive: (epoch: number, expectedUserId?: string | null) => boolean;
  isCurrentEpoch: (epoch: number) => boolean;
};

export type SignOutPlan = {
  proceed: boolean;
  requireWarning: boolean;
  retainUserQueue: true;
};

const EXPIRED_AUTH_CODES = new Set([
  "authentication_required",
  "bad_jwt",
  "invalid_grant",
  "invalid_jwt",
  "pgrst301",
  "refresh_token_not_found",
  "session_expired",
  "session_not_found",
  "user_not_found",
]);

const EXPIRED_AUTH_MESSAGES = [
  "invalid refresh token",
  "refresh token not found",
  "jwt expired",
  "token is expired",
  "session_not_found",
  "session expired",
  "invalid jwt",
  "user from sub claim in jwt does not exist",
  "auth session missing",
];

/**
 * Tracks monotonically increasing session epochs so late async responses from
 * previous users or signed-out sessions cannot mutate current application state.
 */
export function createSessionEpochTracker(
  initialUserId: string | null = null,
): SessionEpochTracker {
  let currentEpoch = 0;
  let activeUserId: string | null = initialUserId;

  return {
    advance(nextUserId: string | null) {
      currentEpoch += 1;
      activeUserId = nextUserId ?? null;
      return currentEpoch;
    },
    current() {
      return currentEpoch;
    },
    currentUserId() {
      return activeUserId;
    },
    isActive(epoch: number, expectedUserId?: string | null) {
      if (epoch !== currentEpoch) return false;
      if (expectedUserId === undefined) return true;
      return activeUserId === expectedUserId;
    },
    isCurrentEpoch(epoch: number) {
      return epoch === currentEpoch;
    },
  };
}

function isExpiredAuthCandidate(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== "object") return false;
  const record = candidate as {
    code?: unknown;
    message?: unknown;
    name?: unknown;
    status?: unknown;
  };

  const status = Number(record.status ?? 0);
  if (status === 401 || status === 403) return true;

  const code = String(record.code ?? "").trim().toLowerCase();
  if (code && EXPIRED_AUTH_CODES.has(code)) return true;

  const name = String(record.name ?? "").trim();
  if (name === "AuthSessionMissingError") return true;

  const message = String(record.message ?? "").toLowerCase();
  return EXPIRED_AUTH_MESSAGES.some((fragment) => message.includes(fragment));
}

/**
 * Identifies authentication failures that invalidate the local session (401/403
 * or expired/invalid refresh tokens) while preserving offline resilience on
 * transient network errors.
 */
export function isAuthExpiredError(error: unknown): boolean {
  let cursor: unknown = error;
  for (let depth = 0; depth < 3 && cursor; depth += 1) {
    if (isExpiredAuthCandidate(cursor)) return true;
    cursor =
      typeof cursor === "object" && cursor !== null && "cause" in cursor
        ? (cursor as { cause?: unknown }).cause
        : null;
  }
  return false;
}

/**
 * Resolves sign-out behavior when unsynced local operations exist. Pending ops
 * stay safely namespaced by userId on-device across sign-outs.
 */
export function resolveSignOutPlan({
  acknowledged,
  pendingCount,
}: {
  acknowledged: boolean;
  pendingCount: number;
}): SignOutPlan {
  const safePendingCount =
    Number.isFinite(pendingCount) && pendingCount > 0
      ? Math.floor(pendingCount)
      : 0;

  if (safePendingCount > 0 && !acknowledged) {
    return {
      proceed: false,
      requireWarning: true,
      retainUserQueue: true,
    };
  }

  return {
    proceed: true,
    requireWarning: false,
    retainUserQueue: true,
  };
}

/**
 * Returns true when transitioning away from an authenticated user (sign-out or
 * account switch) so React Query caches from the previous user are wiped.
 */
export function shouldClearSessionCache(
  previousUserId: string | null | undefined,
  nextUserId: string | null | undefined,
): boolean {
  const prev = previousUserId ?? null;
  const next = nextUserId ?? null;
  return prev !== null && prev !== next;
}
