import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  contributeToGoalAtomically,
  generateGoalContributionIdempotencyKey,
} from "../../src/features/goals/goal-contribution.ts";
import { BackendError } from "../../src/services/backend/errors.ts";

const NOW = "2026-12-01T12:00:00.000Z";

function createGoalContributionRpcSimulator({
  authenticatedUserId = "user-1",
  goals = [
    {
      id: "goal-1",
      user_id: "user-1",
      workspace_id: "ws-1",
      title: "Emergency reserve",
      goal_type: "saving",
      target_amount: 2000,
      saved_amount: 1000,
      currency_code: "USD",
      target_date: null,
      notes: null,
      icon_name: "shield-outline",
      color: "#7E9E78",
      status: "active",
      completed_at: null,
      created_at: NOW,
      updated_at: NOW,
    },
  ],
  memberWorkspaces = new Set(["ws-1"]),
} = {}) {
  const goalMap = new Map(goals.map((g) => [g.id, structuredClone(g)]));
  const ledger = new Map();
  let lockChain = Promise.resolve();
  let rpcCalls = 0;

  function withRowLock(fn) {
    const next = lockChain.then(fn, fn);
    lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    goalMap,
    ledger,
    get rpcCalls() {
      return rpcCalls;
    },
    async rpc(fnName, params, { mode = "commit", delayMs = 0 } = {}) {
      assert.equal(fnName, "contribute_to_goal");
      rpcCalls += 1;

      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      return withRowLock(async () => {
        if (!authenticatedUserId) {
          return {
            data: null,
            error: { code: "42501", message: "Authentication required." },
          };
        }

        const key = String(params.p_idempotency_key ?? "").trim();
        if (!key) {
          return {
            data: null,
            error: { code: "22023", message: "Idempotency key required." },
          };
        }

        const amount = Math.round(Number(params.p_amount) * 100) / 100;
        if (!Number.isFinite(amount) || amount <= 0 || amount > 9999999999.99) {
          return {
            data: null,
            error: { code: "22023", message: "Invalid contribution amount." },
          };
        }

        const goal = goalMap.get(params.p_goal_id);
        if (!goal) {
          return {
            data: null,
            error: { code: "P0002", message: "Goal not found." },
          };
        }

        if (
          goal.user_id !== authenticatedUserId ||
          (params.p_workspace_id && goal.workspace_id !== params.p_workspace_id) ||
          !memberWorkspaces.has(goal.workspace_id)
        ) {
          return {
            data: null,
            error: {
              code: "42501",
              message: "Not allowed to contribute to this goal.",
            },
          };
        }

        const ledgerKey = `${authenticatedUserId}:${key}`;
        const existing = ledger.get(ledgerKey);
        if (existing) {
          if (existing.goal_id !== params.p_goal_id || existing.amount !== amount) {
            return {
              data: null,
              error: {
                code: "23505",
                message: "Contribution idempotency key reused with different payload.",
              },
            };
          }
          return {
            data: {
              goal: structuredClone(goal),
              contribution: structuredClone(existing),
            },
            error: null,
          };
        }

        const contribution = {
          id: `contrib-${ledger.size + 1}`,
          goal_id: goal.id,
          workspace_id: goal.workspace_id,
          user_id: authenticatedUserId,
          idempotency_key: key,
          amount,
          created_at: NOW,
        };
        ledger.set(ledgerKey, contribution);

        const nextSaved = Math.min(
          9999999999.99,
          Math.round((goal.saved_amount + amount) * 100) / 100,
        );
        goal.saved_amount = nextSaved;
        if (nextSaved >= goal.target_amount) {
          goal.status = "completed";
          goal.completed_at = goal.completed_at ?? NOW;
        }
        goal.updated_at = NOW;
        goalMap.set(goal.id, goal);

        if (mode === "timeout_after_commit") {
          return {
            data: null,
            error: { message: "Network request failed: timeout waiting for response" },
          };
        }

        return {
          data: {
            goal: structuredClone(goal),
            contribution: structuredClone(contribution),
          },
          error: null,
        };
      });
    },
  };
}

test("concurrent contributions to the same goal both count cleanly without overwriting each other", async () => {
  const sim = createGoalContributionRpcSimulator();

  const [first, second] = await Promise.all([
    contributeToGoalAtomically({
      amount: 500,
      goalId: "goal-1",
      idempotencyKey: "goal:contrib:concurrent-1",
      workspaceId: "ws-1",
      invokeRpc: (fn, params) => sim.rpc(fn, params, { delayMs: 15 }),
    }),
    contributeToGoalAtomically({
      amount: 500,
      goalId: "goal-1",
      idempotencyKey: "goal:contrib:concurrent-2",
      workspaceId: "ws-1",
      invokeRpc: (fn, params) => sim.rpc(fn, params, { delayMs: 5 }),
    }),
  ]);

  assert.equal(sim.goalMap.get("goal-1")?.saved_amount, 2000);
  assert.equal(sim.goalMap.get("goal-1")?.status, "completed");
  assert.ok(sim.goalMap.get("goal-1")?.completed_at);
  assert.equal(sim.ledger.size, 2);
  assert.equal(first.contribution.amount, 500);
  assert.equal(second.contribution.amount, 500);
});

test("network timeout retry replays committed contribution without double-counting and rejects conflicting payload reuse", async () => {
  const sim = createGoalContributionRpcSimulator();
  let attempt = 0;

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 400,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:retry-1",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => {
          attempt += 1;
          return sim.rpc(fn, params, {
            mode: attempt === 1 ? "timeout_after_commit" : "commit",
          });
        },
      }),
    (err) => err instanceof BackendError && err.code === "NETWORK_UNAVAILABLE",
  );

  assert.equal(sim.goalMap.get("goal-1")?.saved_amount, 1400);

  const replayed = await contributeToGoalAtomically({
    amount: 400,
    goalId: "goal-1",
    idempotencyKey: "goal:contrib:retry-1",
    workspaceId: "ws-1",
    invokeRpc: (fn, params) => sim.rpc(fn, params, { mode: "commit" }),
  });

  assert.equal(sim.goalMap.get("goal-1")?.saved_amount, 1400);
  assert.equal(replayed.goal.saved_amount, 1400);
  assert.equal(replayed.contribution.amount, 400);

  // Reusing the same idempotencyKey with a different amount rejects with CONFLICT
  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 250,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:retry-1",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => sim.rpc(fn, params, { mode: "commit" }),
      }),
    (err) => err instanceof BackendError && err.code === "CONFLICT",
  );

  // Reusing the same idempotencyKey with a different goal rejects with CONFLICT
  sim.goalMap.set("goal-2", {
    ...sim.goalMap.get("goal-1"),
    id: "goal-2",
    saved_amount: 0,
    status: "active",
    completed_at: null,
  });

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 400,
        goalId: "goal-2",
        idempotencyKey: "goal:contrib:retry-1",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => sim.rpc(fn, params, { mode: "commit" }),
      }),
    (err) => err instanceof BackendError && err.code === "CONFLICT",
  );

  assert.equal(sim.goalMap.get("goal-1")?.saved_amount, 1400);
  assert.equal(sim.goalMap.get("goal-2")?.saved_amount, 0);
});

test("invalid, non-positive, oversized, or missing-key inputs fail validation before calling RPC", async () => {
  let rpcCalled = false;
  const invokeRpc = async () => {
    rpcCalled = true;
    return { data: null, error: null };
  };

  for (const badAmount of [-50, 0, NaN, Infinity, 10_000_000_000, 10.123, "abc", "0", "-1"]) {
    await assert.rejects(
      () =>
        contributeToGoalAtomically({
          amount: badAmount,
          goalId: "goal-1",
          idempotencyKey: "goal:contrib:valid-key",
          workspaceId: "ws-1",
          invokeRpc,
        }),
      (err) => err instanceof BackendError && err.code === "VALIDATION_FAILED",
      `Expected amount ${String(badAmount)} to fail validation`,
    );
  }

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "   ",
        idempotencyKey: "goal:contrib:valid-key",
        workspaceId: "ws-1",
        invokeRpc,
      }),
    (err) => err instanceof BackendError && err.code === "VALIDATION_FAILED",
  );

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "goal-1",
        idempotencyKey: "   ",
        workspaceId: "ws-1",
        invokeRpc,
      }),
    (err) => err instanceof BackendError && err.code === "VALIDATION_FAILED",
  );

  assert.equal(rpcCalled, false);
});

test("unauthenticated, unowned, cross-workspace, and missing goal errors map cleanly to BackendError", async () => {
  const unauthSim = createGoalContributionRpcSimulator({ authenticatedUserId: null });
  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:unauth",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => unauthSim.rpc(fn, params),
      }),
    (err) => err instanceof BackendError && err.code === "PERMISSION_DENIED",
  );

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:jwt-expired",
        workspaceId: "ws-1",
        invokeRpc: async () => ({
          data: null,
          error: { code: "PGRST301", message: "JWT expired", status: 401 },
        }),
      }),
    (err) => err instanceof BackendError && err.code === "AUTHENTICATION_REQUIRED",
  );

  const otherUserSim = createGoalContributionRpcSimulator({ authenticatedUserId: "user-2" });
  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:unowned",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => otherUserSim.rpc(fn, params),
      }),
    (err) => err instanceof BackendError && err.code === "PERMISSION_DENIED",
  );

  const crossWsSim = createGoalContributionRpcSimulator();
  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "goal-1",
        idempotencyKey: "goal:contrib:cross-ws",
        workspaceId: "ws-other",
        invokeRpc: (fn, params) => crossWsSim.rpc(fn, params),
      }),
    (err) => err instanceof BackendError && err.code === "PERMISSION_DENIED",
  );

  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: 100,
        goalId: "missing-goal",
        idempotencyKey: "goal:contrib:missing",
        workspaceId: "ws-1",
        invokeRpc: (fn, params) => crossWsSim.rpc(fn, params),
      }),
    (err) => err instanceof BackendError && err.code === "RESOURCE_NOT_FOUND",
  );
});

test("generateGoalContributionIdempotencyKey produces unique valid keys", () => {
  const k1 = generateGoalContributionIdempotencyKey();
  const k2 = generateGoalContributionIdempotencyKey();
  assert.ok(k1.length >= 16 && k1.length <= 128);
  assert.ok(k2.length >= 16 && k2.length <= 128);
  assert.notEqual(k1, k2);
});

test("forward migration and goals screen enforce atomic idempotent contributions", async () => {
  const sql = await readFile(
    new URL(
      "../../supabase/migrations/20261202001100_atomic_goal_contributions.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const goalsScreen = await readFile(
    new URL("../../src/screens/goals/goals-screen.tsx", import.meta.url),
    "utf8",
  );
  const goalService = await readFile(
    new URL("../../src/services/supabase/goal-service.ts", import.meta.url),
    "utf8",
  );

  assert.match(sql, /create table if not exists public\.goal_contributions/i);
  assert.match(sql, /unique\s*\(\s*user_id\s*,\s*idempotency_key\s*\)/i);
  assert.match(sql, /alter table public\.goal_contributions enable row level security/i);
  assert.match(sql, /revoke all on table public\.goal_contributions/i);
  assert.match(sql, /grant select on table public\.goal_contributions to authenticated/i);
  assert.match(sql, /create or replace function public\.contribute_to_goal\(/i);
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /from public\.goals[\s\S]*for update/i);
  assert.match(sql, /public\.is_workspace_member\(/i);
  assert.match(sql, /revoke all on function public\.contribute_to_goal/i);
  assert.match(
    sql,
    /grant execute on function public\.contribute_to_goal[\s\S]*to authenticated;/i,
  );
  assert.doesNotMatch(sql, /^grant[^;]*\bto\s+(anon|public)\b/im);

  assert.match(goalService, /contribute_to_goal/);
  assert.match(goalService, /contributeToGoalAtomically/);
  assert.match(goalsScreen, /useContributeToGoal/);
  assert.doesNotMatch(goalsScreen, /selectedGoal\.saved_amount\s*\+\s*amount/);
});
