import type { GoalContributionResult } from "@/contracts/backend";
import { BackendError, toBackendError } from "../../services/backend/errors.ts";
import { MAX_MONETARY_AMOUNT, parseAmountInput } from "../../utils/validators.ts";

export type ContributeToGoalRpcArgs = {
  p_goal_id: string;
  p_amount: number;
  p_idempotency_key: string;
  p_workspace_id?: string | null;
};

export type ContributeToGoalRpcInvoker = (
  fnName: "contribute_to_goal",
  params: ContributeToGoalRpcArgs,
) => Promise<{
  data: unknown;
  error: unknown;
}>;

export type ContributeToGoalInput = {
  goalId: string;
  amount: number | string;
  idempotencyKey: string;
  workspaceId?: string | null;
};

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Generates a stable per-attempt idempotency token for goal contributions. */
export function generateGoalContributionIdempotencyKey(): string {
  const token =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}_${Math.random().toString(36).slice(2, 8)}`;
  return `goal:contrib:${token}`;
}

function validateContributionAmount(rawAmount: number | string): number {
  if (typeof rawAmount === "string") {
    const parsed = parseAmountInput(rawAmount);
    if (!parsed.ok) {
      throw new BackendError({
        code: "VALIDATION_FAILED",
        message: parsed.message,
      });
    }
    return parsed.value;
  }

  if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount)) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Enter a valid finite amount.",
    });
  }

  if (rawAmount <= 0) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Enter an amount greater than zero.",
    });
  }

  if (rawAmount > MAX_MONETARY_AMOUNT) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Amount exceeds the maximum supported value.",
    });
  }

  if (Math.round(rawAmount * 100) / 100 !== rawAmount) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Enter an amount with at most 2 decimal places.",
    });
  }

  return rawAmount;
}

function parseContributionResult(data: unknown): GoalContributionResult | null {
  if (!isRecord(data)) return null;
  if (!isRecord(data.goal) || !isRecord(data.contribution)) return null;
  if (
    typeof data.goal.id !== "string" ||
    typeof data.contribution.id !== "string"
  ) {
    return null;
  }
  return {
    goal: data.goal as unknown as GoalContributionResult["goal"],
    contribution:
      data.contribution as unknown as GoalContributionResult["contribution"],
  };
}

/**
 * Atomically applies a goal contribution through `contribute_to_goal`,
 * validating inputs locally before RPC dispatch and mapping conflicts/auth
 * errors cleanly to `BackendError`.
 */
export async function contributeToGoalAtomically({
  amount,
  goalId,
  idempotencyKey,
  invokeRpc,
  workspaceId = null,
}: ContributeToGoalInput & {
  invokeRpc: ContributeToGoalRpcInvoker;
}): Promise<GoalContributionResult> {
  const normalizedGoalId = typeof goalId === "string" ? goalId.trim() : "";
  if (!normalizedGoalId) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "Select a goal before adding funds.",
    });
  }

  const normalizedKey =
    typeof idempotencyKey === "string" ? idempotencyKey.trim() : "";
  if (!normalizedKey || normalizedKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BackendError({
      code: "VALIDATION_FAILED",
      message: "A valid contribution idempotency key is required.",
    });
  }

  let normalizedWorkspaceId: string | null = null;
  if (workspaceId != null) {
    normalizedWorkspaceId =
      typeof workspaceId === "string" ? workspaceId.trim() : "";
    if (!normalizedWorkspaceId) {
      throw new BackendError({
        code: "VALIDATION_FAILED",
        message: "A valid workspace identifier is required.",
      });
    }
  }

  const normalizedAmount = validateContributionAmount(amount);

  const { data, error } = await invokeRpc("contribute_to_goal", {
    p_goal_id: normalizedGoalId,
    p_amount: normalizedAmount,
    p_idempotency_key: normalizedKey,
    p_workspace_id: normalizedWorkspaceId,
  });

  if (error) {
    const mapped = toBackendError(error, "GOAL_WRITE_FAILED");
    const rawMessage =
      isRecord(error) && typeof error.message === "string" ? error.message : "";
    if (
      mapped.code === "CONFLICT" &&
      rawMessage.toLowerCase().includes("idempotency")
    ) {
      throw new BackendError({
        cause: error,
        code: "CONFLICT",
        message:
          "This contribution request was already processed with different details. Refresh your goals and try again.",
      });
    }
    throw mapped;
  }

  const parsed = parseContributionResult(data);
  if (!parsed) {
    throw new BackendError({
      code: "GOAL_WRITE_FAILED",
      message: "Goal contribution returned an incomplete server response.",
    });
  }

  return parsed;
}
