import type { GoalContributionResult } from "@/contracts/backend";
import {
  contributeToGoalAtomically,
  type ContributeToGoalInput,
} from "@/features/goals/goal-contribution";
import type { Goal, GoalInsert, GoalUpdate } from "@/types/domain/goal";
import { MAX_MONETARY_AMOUNT } from "@/utils/validators";
import {
  PREVIEW_USER,
  PREVIEW_WORKSPACE_ID,
} from "@/fixtures/preview-data";

function futureDate(daysFromNow: number) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const now = new Date().toISOString();

let previewGoals: Goal[] = [
  {
    id: "preview-goal-reserve",
    user_id: PREVIEW_USER.uid,
    workspace_id: PREVIEW_WORKSPACE_ID,
    title: "Emergency reserve",
    goal_type: "saving",
    target_amount: 12000,
    saved_amount: 5800,
    currency_code: "USD",
    target_date: futureDate(180),
    notes: "Build six months of quiet operating room.",
    icon_name: "shield-outline",
    color: "#7E9E78",
    status: "active",
    completed_at: null,
    created_at: now,
    updated_at: now,
  },
  {
    id: "preview-goal-studio",
    user_id: PREVIEW_USER.uid,
    workspace_id: PREVIEW_WORKSPACE_ID,
    title: "Studio move",
    goal_type: "item",
    target_amount: 6500,
    saved_amount: 2100,
    currency_code: "USD",
    target_date: futureDate(92),
    notes: "Deposit, moving costs, and the first month.",
    icon_name: "home-outline",
    color: "#8E82C9",
    status: "active",
    completed_at: null,
    created_at: now,
    updated_at: now,
  },
  {
    id: "preview-goal-laptop",
    user_id: PREVIEW_USER.uid,
    workspace_id: PREVIEW_WORKSPACE_ID,
    title: "Laptop refresh",
    goal_type: "item",
    target_amount: 2400,
    saved_amount: 2400,
    currency_code: "USD",
    target_date: futureDate(-24),
    notes: "Completed without drawing from the reserve.",
    icon_name: "laptop",
    color: "#63A6B3",
    status: "completed",
    completed_at: now,
    created_at: now,
    updated_at: now,
  },
];

export async function listPreviewGoals() {
  return [...previewGoals].sort((first, second) => {
    if (first.status !== second.status) {
      return first.status === "active" ? -1 : 1;
    }
    return (first.target_date ?? "9999").localeCompare(
      second.target_date ?? "9999",
    );
  });
}

export async function createPreviewGoal(payload: GoalInsert) {
  const goal: Goal = {
    ...payload,
    id: `preview-goal-${Date.now()}`,
    completed_at: payload.completed_at ?? null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  previewGoals = [goal, ...previewGoals];
  return goal;
}

export async function updatePreviewGoal(id: string, payload: GoalUpdate) {
  const current = previewGoals.find((goal) => goal.id === id);
  if (!current) throw new Error("Goal not found in preview data.");
  const updated: Goal = {
    ...current,
    ...payload,
    updated_at: new Date().toISOString(),
  };
  previewGoals = previewGoals.map((goal) => (goal.id === id ? updated : goal));
  return updated;
}

export async function deletePreviewGoal(id: string) {
  previewGoals = previewGoals.filter((goal) => goal.id !== id);
}

const previewGoalContributions = new Map<
  string,
  { goalId: string; amount: number; contribution: GoalContributionResult["contribution"] }
>();

export async function contributePreviewGoal(
  input: ContributeToGoalInput,
): Promise<GoalContributionResult> {
  return contributeToGoalAtomically({
    ...input,
    invokeRpc: async (_fnName, params) => {
      const current = previewGoals.find((goal) => goal.id === params.p_goal_id);
      if (!current) {
        return {
          data: null,
          error: { code: "P0002", message: "Goal not found." },
        };
      }
      if (
        params.p_workspace_id != null &&
        current.workspace_id !== params.p_workspace_id
      ) {
        return {
          data: null,
          error: {
            code: "42501",
            message: "Not allowed to contribute to this goal.",
          },
        };
      }

      const existing = previewGoalContributions.get(params.p_idempotency_key);
      if (existing) {
        if (
          existing.goalId !== params.p_goal_id ||
          existing.amount !== params.p_amount
        ) {
          return {
            data: null,
            error: {
              code: "23505",
              message:
                "Contribution idempotency key reused with different payload.",
            },
          };
        }
        return {
          data: {
            goal: current,
            contribution: existing.contribution,
          },
          error: null,
        };
      }

      const timestamp = new Date().toISOString();
      const nextSaved = Math.min(
        MAX_MONETARY_AMOUNT,
        Math.round((current.saved_amount + params.p_amount) * 100) / 100,
      );
      const nextStatus =
        nextSaved >= current.target_amount ? "completed" : current.status;
      const updated: Goal = {
        ...current,
        saved_amount: nextSaved,
        status: nextStatus,
        completed_at:
          nextStatus === "completed"
            ? current.completed_at ?? timestamp
            : current.completed_at,
        updated_at: timestamp,
      };
      previewGoals = previewGoals.map((goal) =>
        goal.id === updated.id ? updated : goal,
      );

      const contribution: GoalContributionResult["contribution"] = {
        id: `preview-contrib-${Date.now()}-${previewGoalContributions.size + 1}`,
        goal_id: updated.id,
        workspace_id: updated.workspace_id,
        user_id: updated.user_id,
        idempotency_key: params.p_idempotency_key,
        amount: params.p_amount,
        created_at: timestamp,
      };
      previewGoalContributions.set(params.p_idempotency_key, {
        goalId: updated.id,
        amount: params.p_amount,
        contribution,
      });

      return {
        data: { goal: updated, contribution },
        error: null,
      };
    },
  });
}
