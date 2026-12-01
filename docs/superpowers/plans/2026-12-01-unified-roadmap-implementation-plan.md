# Finance Tracker — Unified Roadmap Implementation Plan (Phases 2–6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver every remaining in-scope functional, security, Play-compliance, statement-import, analytics, reminder, and Telegram requirement (roadmap items `2–70`, excluding already-completed Phase 1 UI `#22`, quick wins `#21`, and Phase 2 Part 1 `#23`, and excluding permanently dropped item `70`) cleanly onto `master` (`bcaded8`).

**Architecture:** Sequential dependency-gated PRs layered directly onto the existing Expo Router + TypeScript + NativeWind v4 + React Query + Zustand client and Supabase Postgres / Edge Functions backend. Pure domain logic lives in `src/features/**` (relative `.ts` imports runnable directly in Node 24 via `pnpm test:backend`), thin authenticated wrappers live in `src/services/**`, UI hooks live in `src/hooks/**`, and all multi-table / financial mutations execute inside `security definer` Postgres RPCs with `set search_path = ''` and `for update` locks.

**Tech Stack:** Expo SDK 58 (`~58.1.0`), React Native `0.88.1`, React `19.3.0`, TypeScript `~6.0.3`, NativeWind `^4.2.2`, `@tanstack/react-query` `^5.90.21`, Zustand `^5.0.11`, `@supabase/supabase-js` `^2.99.1`, AsyncStorage + `expo-secure-store`, Supabase Postgres + Deno Edge Functions, Node 24 `--experimental-strip-types` test runner.

**Spec:** `FINANCE_TRACKER_MASTER_BUILD_PROMPT.md` (roadmap items `1–70` and Sections `B1–B5`).

## Global Constraints

- **Completed baseline:** `master` at `bcaded8` already includes Part A UI (`#22`), Phase 1 quick wins (`#21`), Task 4 contract centralization (`d231ff4`), Task 2 fail-closed App Lock (`3f135e2`), Task 1 atomic draft confirmation (`f3c512d` / `20261201001000_atomic_draft_confirmation.sql`), and strict amount validation (`src/utils/validators.ts`).
- **Forward-only migrations:** Never edit deployed migrations (`20260803000100` through `20261201001000`). Add sequential forward migrations only when a PR introduces its feature.
- **No dropped capture permissions (item `70`):** Never add `READ_SMS`, `RECEIVE_SMS`, Android `NotificationListenerService`, `sms_capture`, or `notification_capture`.
- **Preserve working UX:** Keep `src/components/ui/pressable.tsx`, all five tabs, existing theme/typography tokens, and existing Telegram bot behavior intact.
- **Test-first & commit hygiene:** Establish a failing test before implementing each task; run `pnpm exec tsc --noEmit`, `pnpm lint`, and `pnpm test:backend` before every commit; use `git commit --no-gpg-sign` on Windows if GPG pinentry is non-interactive.
- **Honest verification:** Local environment lacks `supabase`, `docker`, and `psql`; Postgres RPCs/RLS migrations require staging verification before production release, and native SecureStore/biometrics/notifications require a physical Android dev build.
- **Hard prerequisite gates:**
  1. Complete **Phase 2 (Tasks 1–3)** before Phase 3 financial changes.
  2. Complete **Phase 3 (Tasks 4–6)** before **Phase 5 Statement Import (Tasks 8–9)**.
  3. Complete **Phase 4 Play Readiness (Task 7)** before any Play Store submission.

---

## Execution Dependency Map

```
[master @ bcaded8]
   ├── PR 2A: Task 1 (Offline Durability & Conflict Resolver: items 25, 26)
   ├── PR 2B: Task 2 (Atomic Goal Contributions: item 28)
   ├── PR 2C: Task 3 (Session Generation & Cache/Queue Isolation: items 2, 7)
   ▼ (Phase 2 complete)
   ├── PR 3A: Task 4 (Confirmed-Only Money, Exact Minor Units, Pagination, Rates: items 9, 11, 12, 16, 19, 21)
   ├── PR 3B: Task 5 (Accounts, Categories, Tx Detail, Offline Receipts, Search, Draft Picker: items 10, 14, 15, 17, 18, 20, 23, 29, 30, 32, 40)
   ├── PR 3C: Task 6 (Auth Recovery vs Authenticated Password Change: items 5, 6)
   ▼ (Phase 3 complete — Gate for Statement Import & Play Readiness)
   ├── PR 4A: Task 7 (Account Deletion, Privacy, Stub Hiding, Cleanup & Manifest Audit: items 3, 31, 33, 35, 37, 39)
   ├── PR 5A: Task 8 (Statement Import Schema, CSV/Excel/PDF Parsers, Balance Check, Fingerprints: items 46–51, 57–59)
   ├── PR 5B: Task 9 (Statement Review, Atomic Batch Commit/Undo, Rules, Reconciliation: items 52–56)
   ├── PR 5C: Task 10 (Deterministic Smart Dashboard Analytics: items 60–66)
   ▼ (Phase 5 complete)
   ├── PR 6A: Task 11 (Opt-In Local Reminders & Today Card: items 41–44)
   └── PR 6B: Task 12 (Extended Telegram Commands: item 45)
```

---

# PART I — REMAINING PHASE 2 FOUNDATIONS (PRs 2A–2C)

---

### Task 1 (PR 2A): Offline Queue Durability, Payload Freezing & Conflict Resolver (Items 25, 26)

**Branch:** `foundation/offline-durability`

**Files:**
- Modify: `src/features/transactions/offline-queue.ts`
- Modify: `src/services/offline/offline-store.ts`
- Modify: `src/services/offline/sync-service.ts`
- Modify: `src/services/supabase/transaction-service.ts`
- Modify: `src/context/offline-context.tsx`
- Create: `src/components/finance/conflict-resolver-sheet.tsx`
- Modify: `src/components/ui/offline-banner.tsx`
- Modify: `src/screens/dashboard/calendar-screen.tsx`
- Test: `tests/backend/offline-queue.test.mjs`

**Interfaces:**
- Consumes: `mutateTransaction` in `src/services/supabase/transaction-service.ts`, `AsyncStorage`, `useOffline()` in `src/context/offline-context.tsx`
- Produces:
  - `PendingOp` schema version `2` with `dispatchedPayloadHash: string | null`, `dispatchedAt: number | null`, `schemaVersion: 2`
  - `enqueueCreateWithCache(...)` / `enqueueMutationWithCache(...)` writing pending op + month cache atomically via rollback journal in `AsyncStorage`
  - `resolveConflictKeepLocal(...)` / `resolveConflictAcceptServer(...)` / `lastSyncedAt: number | null` on `OfflineContext`

- [ ] **Step 1: Write failing regression tests for crash boundaries, frozen dispatched payload, and conflict resolution**

Append to `tests/backend/offline-queue.test.mjs`:

```js
import {
  freezeOperationForDispatch,
  assertFrozenPayloadUnchanged,
  migratePendingOpRecord,
} from "../../src/features/transactions/offline-queue.ts";

test("freezing an in-flight operation prevents mutating payload/key on retry", () => {
  const op = {
    createdAt: 1000,
    id: "op_1",
    idempotencyKey: "transaction:create:abc",
    lastAttemptAt: null,
    lastError: null,
    nextRetryAt: 0,
    opType: "create",
    payload: {
      data: {
        account_id: "acc-1",
        amount: 2500,
        base_currency_code: "NGN",
        category_id: "eat",
        currency_code: "NGN",
        exchange_rate: 1,
        note: "Lunch",
        transaction_date: "2026-12-01",
        type: "Expenditure",
        user_id: "u1",
        workspace_id: "w1",
      },
      source: "mobile_app",
      tempId: "tmp-1",
    },
    retryCount: 0,
    status: "queued",
    updatedAt: 1000,
    userId: "u1",
  };

  const frozen = freezeOperationForDispatch(op, 2000);
  assert.equal(frozen.status, "syncing");
  assert.ok(frozen.dispatchedPayloadHash);

  const mutatedAttempt = {
    ...frozen,
    payload: { ...frozen.payload, data: { ...frozen.payload.data, amount: 9999 } },
  };
  assert.throws(
    () => assertFrozenPayloadUnchanged(frozen, mutatedAttempt),
    /frozen/i,
  );
});

test("legacy v1 pending operations migrate cleanly without dropping queued edits", () => {
  const migrated = migratePendingOpRecord({
    id: "op_legacy",
    idempotencyKey: "k1",
    opType: "delete",
    payload: { transactionId: "tx-1", expectedRevision: 2 },
    retryCount: 1,
    status: "failed",
    userId: "u1",
  });
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.idempotencyKey, "k1");
  assert.equal(migrated.dispatchedPayloadHash, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:backend`
Expected: FAIL (`freezeOperationForDispatch`, `assertFrozenPayloadUnchanged`, `migratePendingOpRecord` are not exported).

- [ ] **Step 3: Implement frozen dispatch state, v1 -> v2 migration, rollback journal, and conflict actions**

In `src/features/transactions/offline-queue.ts`:
```ts
export function stablePayloadHash(value: unknown): string {
  const canonical = JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.keys(v)
          .sort()
          .reduce<Record<string, unknown>>((acc, key) => {
            acc[key] = (v as Record<string, unknown>)[key];
            return acc;
          }, {})
      : v,
  );
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function freezeOperationForDispatch<T extends PendingOp>(
  op: T,
  now: number,
): T & { dispatchedAt: number; dispatchedPayloadHash: string; schemaVersion: 2 } {
  const hash = op.dispatchedPayloadHash ?? stablePayloadHash(op.payload);
  return {
    ...op,
    dispatchedAt: op.dispatchedAt ?? now,
    dispatchedPayloadHash: hash,
    lastAttemptAt: now,
    schemaVersion: 2,
    status: "syncing",
    updatedAt: now,
  };
}

export function assertFrozenPayloadUnchanged(frozen: PendingOp, candidate: PendingOp) {
  if (!frozen.dispatchedPayloadHash) return;
  if (stablePayloadHash(candidate.payload) !== frozen.dispatchedPayloadHash) {
    throw new Error("Cannot alter payload or key of a frozen in-flight operation.");
  }
}
```
In `src/services/offline/offline-store.ts`:
- Write queue + cache changes inside a single `withKeyLock` transaction using a staging snapshot of `(queueKey, cacheKey)`: if writing either key fails, restore both previous strings before rethrowing.
- Track `lastSyncedAt` per `(userId, workspaceId)` key.
- In `src/services/offline/sync-service.ts`: call `freezeOperationForDispatch` before hitting Supabase; on timeout retry re-send the exact frozen payload & `idempotencyKey`; store `serverConflictRecord` metadata when receiving `CONFLICT`.
- Build `src/components/finance/conflict-resolver-sheet.tsx` allowing the user per conflicted op to inspect local vs server values and either **Keep mine** (re-queues with fresh `idempotencyKey` and updated `expectedRevision`) or **Use server** (removes pending op and replaces cache with server row). Link `OfflineBanner` and Calendar's conflict row to open this sheet and display formatted `lastSyncedAt`.

- [ ] **Step 4: Run verification**

Run:
```bash
pnpm exec tsc --noEmit
pnpm lint
pnpm test:backend
```
Expected: `TSC_EXIT=0`, `LINT_EXIT=0`, `TEST_EXIT=0`.

- [ ] **Step 5: Commit Task 1**

```bash
git add -A
git commit --no-gpg-sign -m "feat(offline): durable atomic queue journal, frozen payloads, and conflict resolver"
```

---

### Task 2 (PR 2B): Atomic Idempotent Goal Contributions (Item 28)

**Branch:** `foundation/atomic-goal-contributions`

**Files:**
- Create: `supabase/migrations/20261202001100_atomic_goal_contributions.sql`
- Modify: `src/contracts/backend.ts`
- Modify: `src/contracts/database.ts`
- Create: `src/features/goals/goal-contribution.ts`
- Modify: `src/services/supabase/goal-service.ts`
- Modify: `src/hooks/use-goals.ts`
- Modify: `src/screens/goals/goals-screen.tsx`
- Test: `tests/backend/goal-contributions.test.mjs`

**Interfaces:**
- Consumes: `public.goals`, `public.is_workspace_member(uuid)`, `parseAmountInput` from `src/utils/validators.ts`, `BackendError`
- Produces:
  - Postgres table `public.goal_contributions` `(id, goal_id, workspace_id, user_id, idempotency_key, amount, created_at)` with `unique (user_id, idempotency_key)` and RLS
  - Postgres RPC `public.contribute_to_goal(p_goal_id uuid, p_amount numeric, p_idempotency_key text, p_workspace_id uuid default null) returns jsonb`
  - Client `contributeToGoal(input)` calling `contributeToGoalAtomically(...)`

- [ ] **Step 1: Write failing unit & SQL security tests for concurrent and retried goal contributions**

Create `tests/backend/goal-contributions.test.mjs`:

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { contributeToGoalAtomically } from "../../src/features/goals/goal-contribution.ts";
import { BackendError } from "../../src/services/backend/errors.ts";

test("two concurrent contributions both count once and timeout retry does not double count", async () => {
  let savedAmount = 1000;
  const ledger = new Map();

  const invokeRpc = async (_fn, params) => {
    const existing = ledger.get(params.p_idempotency_key);
    if (existing) {
      if (existing.amount !== params.p_amount) {
        return { data: null, error: { code: "23505", message: "Idempotency mismatch" } };
      }
      return { data: { goal: { id: params.p_goal_id, saved_amount: existing.savedAfter } }, error: null };
    }
    savedAmount += params.p_amount;
    ledger.set(params.p_idempotency_key, { amount: params.p_amount, savedAfter: savedAmount });
    return { data: { goal: { id: params.p_goal_id, saved_amount: savedAmount } }, error: null };
  };

  await contributeToGoalAtomically({
    amount: 500,
    goalId: "goal-1",
    idempotencyKey: "goal:contrib:1",
    workspaceId: "ws-1",
    invokeRpc,
  });
  await contributeToGoalAtomically({
    amount: 300,
    goalId: "goal-1",
    idempotencyKey: "goal:contrib:2",
    workspaceId: "ws-1",
    invokeRpc,
  });
  // Retry op 1 after timeout
  const replayed = await contributeToGoalAtomically({
    amount: 500,
    goalId: "goal-1",
    idempotencyKey: "goal:contrib:1",
    workspaceId: "ws-1",
    invokeRpc,
  });

  assert.equal(savedAmount, 1800);
  assert.ok(replayed.goal);
});

test("rejects non-positive/invalid amounts and asserts forward migration locks goal row", async () => {
  await assert.rejects(
    () =>
      contributeToGoalAtomically({
        amount: -50,
        goalId: "goal-1",
        idempotencyKey: "k1",
        workspaceId: "ws-1",
        invokeRpc: async () => ({ data: null, error: null }),
      }),
    (err) => err instanceof BackendError && err.code === "VALIDATION_FAILED",
  );

  const sql = await readFile(
    new URL("../../supabase/migrations/20261202001100_atomic_goal_contributions.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /create or replace function public\.contribute_to_goal\(/i);
  assert.match(sql, /for update/i);
  assert.match(sql, /set search_path = ''/i);
  assert.match(sql, /grant execute on function public\.contribute_to_goal[\s\S]*to authenticated;/i);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/goal-contributions.test.mjs`
Expected: FAIL (`goal-contribution.ts` not found).

- [ ] **Step 3: Create migration `20261202001100_atomic_goal_contributions.sql`, feature helper, and UI wiring**

SQL core in `supabase/migrations/20261202001100_atomic_goal_contributions.sql`:
```sql
create table if not exists public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.goals (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null,
  idempotency_key text not null,
  amount numeric(12, 2) not null check (amount > 0 and amount <= 9999999999.99),
  created_at timestamp with time zone not null default timezone('utc', now()),
  unique (user_id, idempotency_key)
);

alter table public.goal_contributions enable row level security;
revoke all on table public.goal_contributions from anon, authenticated;
grant select on table public.goal_contributions to authenticated;
create policy "Users can view own goal contributions"
  on public.goal_contributions for select to authenticated
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id));

create or replace function public.contribute_to_goal(
  p_goal_id uuid,
  p_amount numeric,
  p_idempotency_key text,
  p_workspace_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_goal public.goals%rowtype;
  v_existing public.goal_contributions%rowtype;
  v_amount numeric(12, 2) := round(p_amount, 2);
  v_key text := trim(coalesce(p_idempotency_key, ''));
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if v_key = '' then
    raise exception 'Idempotency key required.' using errcode = '22023';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount > 9999999999.99 then
    raise exception 'Invalid contribution amount.' using errcode = '22023';
  end if;

  select * into v_goal from public.goals g where g.id = p_goal_id for update;
  if not found then
    raise exception 'Goal not found.' using errcode = 'P0002';
  end if;
  if v_goal.user_id <> v_user_id or (p_workspace_id is not null and v_goal.workspace_id <> p_workspace_id) or not public.is_workspace_member(v_goal.workspace_id) then
    raise exception 'Not allowed to contribute to this goal.' using errcode = '42501';
  end if;

  select * into v_existing from public.goal_contributions c
  where c.user_id = v_user_id and c.idempotency_key = v_key;
  if found then
    if v_existing.goal_id <> p_goal_id or v_existing.amount <> v_amount then
      raise exception 'Contribution idempotency key reused with different payload.' using errcode = '23505';
    end if;
    return jsonb_build_object('goal', to_jsonb(v_goal), 'contribution', to_jsonb(v_existing));
  end if;

  insert into public.goal_contributions (goal_id, workspace_id, user_id, idempotency_key, amount)
  values (v_goal.id, v_goal.workspace_id, v_user_id, v_key, v_amount)
  returning * into v_existing;

  update public.goals
  set saved_amount = least(9999999999.99, saved_amount + v_amount),
      status = case when saved_amount + v_amount >= target_amount then 'completed' else status end,
      completed_at = case when saved_amount + v_amount >= target_amount and completed_at is null then timezone('utc', now()) else completed_at end,
      updated_at = timezone('utc', now())
  where id = v_goal.id
  returning * into v_goal;

  return jsonb_build_object('goal', to_jsonb(v_goal), 'contribution', to_jsonb(v_existing));
end;
$$;

revoke all on function public.contribute_to_goal(uuid, numeric, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.contribute_to_goal(uuid, numeric, text, uuid) to authenticated;
```

Wire `src/features/goals/goal-contribution.ts`, `src/contracts/database.ts`, `src/services/supabase/goal-service.ts`, `useContributeToGoal` in `src/hooks/use-goals.ts` (generating a stable UUID/token key per user submission so retries keep the same `idempotencyKey`), and replace the read-modify-write `updateGoal` contribution in `src/screens/goals/goals-screen.tsx`.

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: `TSC_EXIT=0`, `LINT_EXIT=0`, `TEST_EXIT=0`.

- [ ] **Step 5: Commit Task 2**

```bash
git add -A
git commit --no-gpg-sign -m "feat(goals): atomic idempotent goal contribution RPC and service"
```

---

### Task 3 (PR 2C): Session Generation Guards, Cache/Queue Isolation & Sign-Out Safety (Items 2, 7)

**Branch:** `foundation/session-isolation`

**Files:**
- Create: `src/features/auth/session-guard.ts`
- Modify: `src/context/auth-context.tsx`
- Modify: `src/context/workspace-context.tsx`
- Modify: `src/context/offline-context.tsx`
- Modify: `src/services/offline/offline-store.ts`
- Modify: `src/screens/profile/profile-screen.tsx`
- Test: `tests/backend/session-isolation.test.mjs`

**Interfaces:**
- Produces: `SessionEpoch` counter helper (`nextEpoch()`, `isCurrentEpoch(epoch)`), `resolveSignOutPolicy({ pendingCount, userConfirmed })`, owner-scoped workspace/offline cleanup that preserves unsynced ops cleanly per `userId` without leaking across accounts

- [ ] **Step 1: Write failing tests for stale session responses, expired tokens, and unsynced sign-out warnings**

Create `tests/backend/session-isolation.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import {
  createSessionEpochTracker,
  resolveSignOutPlan,
} from "../../src/features/auth/session-guard.ts";

test("stale async responses from a previous session epoch are ignored", () => {
  const tracker = createSessionEpochTracker();
  const epochA = tracker.current();
  const epochB = tracker.advance("user-2");

  assert.equal(tracker.isActive(epochA, "user-1"), false);
  assert.equal(tracker.isActive(epochB, "user-2"), true);

  tracker.advance(null); // logout
  assert.equal(tracker.isActive(epochB, "user-2"), false);
});

test("signing out with unsynced changes warns user and retains per-user queue unless discarded", () => {
  assert.deepEqual(resolveSignOutPlan({ pendingCount: 3, acknowledged: false }), {
    proceed: false,
    requireWarning: true,
    retainUserQueue: true,
  });
  assert.deepEqual(resolveSignOutPlan({ pendingCount: 3, acknowledged: true }), {
    proceed: true,
    requireWarning: false,
    retainUserQueue: true,
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/session-isolation.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement `session-guard.ts`, wire React Query cache clearing + epoch guards on signOut/session switch, and add sign-out warning prompt in `profile-screen.tsx`**

- On logout / user change in `AuthProvider` (`src/context/auth-context.tsx`): advance epoch immediately, call `queryClient.clear()` so user A's cached query responses never render for user B, and ignore any late `getUser()`/`getFinanceWorkspace()` promise resolved after epoch change.
- Retain user A's pending offline queue safely under `userId` namespace (do NOT delete unsent ops on logout; if `pendingCount > 0`, `profile-screen.tsx` alerts `"You have N unsynced entries — they will stay queued on this device for your next sign-in"` with `Cancel` / `Sign out` confirmation).
- Add expired-session test (`401`/`403` triggers clean redirect/sign-out without retaining broken authenticated state).

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
git add -A
git commit --no-gpg-sign -m "fix(auth): session epoch guards, query cache isolation, and unsynced sign-out safety"
```

---

# PART II — PHASE 3: CORE WORKFLOWS & FINANCIAL CORRECTNESS (PRs 3A–3C)

---

### Task 4 (PR 3A): Confirmed-Only Reports, Exact Money Math, Manual FX Rates & Pagination (Items 9, 11, 12, 16, 19, 21)

**Branch:** `feat/financial-correctness`

**Files:**
- Create: `src/utils/money.ts`
- Modify: `src/features/transactions/analytics.ts`
- Modify: `src/services/supabase/transaction-service.ts`
- Modify: `src/screens/dashboard/home-screen.tsx`
- Modify: `src/screens/dashboard/stats-screen.tsx`
- Modify: `src/screens/dashboard/calendar-screen.tsx`
- Modify: `src/hooks/use-transactions.ts`
- Test: `tests/backend/financial-correctness.test.mjs`

**Interfaces:**
- Produces:
  - `toMinorUnits(amount, currencyScale = 2): number` / `fromMinorUnits(minor, scale = 2): number` / `sumMinorUnits(...)` / `multiplyByExchangeRate(amount, rate, scale = 2): number`
  - `partitionTransactionsForReporting(transactions, baseCurrencyCode, { includeUnsynced })` separating `confirmed`, `pendingLocalCount`, `excludedCurrencyCount`, `excludedCurrencies: string[]`
  - `listTransactionsPaginated(...)` fetching all pages cleanly via `.range(from, to)`

- [ ] **Step 1: Write failing tests for minor-unit precision, confirmed-only totals, excluded currencies, and FX rate requirement**

Create `tests/backend/financial-correctness.test.mjs`:

```js
import assert from "node:assert/strict";
import test from "node:test";
import {
  fromMinorUnits,
  multiplyByExchangeRate,
  sumAmountsExact,
  toMinorUnits,
} from "../../src/utils/money.ts";
import { calcMonthSummary, partitionTransactionsForReporting } from "../../src/features/transactions/analytics.ts";

test("exact decimal arithmetic eliminates IEEE-754 drift like 0.1 + 0.2", () => {
  assert.equal(sumAmountsExact([0.1, 0.2, 19.99]), 20.29);
  assert.equal(toMinorUnits(1234.56), 123456);
  assert.equal(fromMinorUnits(123456), 1234.56);
  assert.equal(multiplyByExchangeRate(19.99, 1550.25), 30989.5);
});

test("reporting excludes deleted, failed, and mismatched base currencies accurately", () => {
  const rows = [
    { id: "1", type: "Revenue", amount: 100, base_amount: 100, base_currency_code: "NGN", currency_code: "NGN", lifecycle: "active", deleted_at: null, sync_state: "synced" },
    { id: "2", type: "Expenditure", amount: 40, base_amount: 40, base_currency_code: "NGN", currency_code: "NGN", lifecycle: "deleted", deleted_at: "2026-12-01", sync_state: "synced" },
    { id: "3", type: "Expenditure", amount: 10, base_amount: 10, base_currency_code: "USD", currency_code: "USD", lifecycle: "active", deleted_at: null, sync_state: "synced" },
    { id: "4", type: "Expenditure", amount: 25, base_amount: 25, base_currency_code: "NGN", currency_code: "NGN", lifecycle: "active", deleted_at: null, sync_state: "queued" },
  ];

  const report = partitionTransactionsForReporting(rows, "NGN");
  assert.equal(report.confirmed.length, 1);
  assert.equal(report.excludedCurrencyCount, 1);
  assert.deepEqual(report.excludedCurrencies, ["USD"]);
  assert.equal(report.unsyncedLocalCount, 1);
  assert.equal(calcMonthSummary(report.confirmed).remaining, 100);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/financial-correctness.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement `src/utils/money.ts`, confirmed reporting partition, full pagination, and manual FX input on Home**

- Create `src/utils/money.ts` using integer minor-unit arithmetic (`Math.round(amount * 100)` or currency scale) across all sums and conversions.
- Update `analytics.ts` to filter `deleted_at == null && lifecycle !== "deleted"`, track `unsyncedLocalCount`, `excludedCurrencyCount`, and `excludedCurrencies`, and label Home summary explicitly as `"Net movement"` (`"Income minus outflow"`) instead of a bank balance.
- Update `src/services/supabase/transaction-service.ts` to paginate `.range()` in batches of `500` until exhausted (instead of stopping at a single page), preserve failed entry drafts in `home-screen.tsx` (do not reset note/amount/category inputs if `saveTransaction` rejects), and prompt for / validate a positive exchange rate whenever transaction currency differs from workspace `default_currency` (never hardcoding `1`).
- In `calendar-screen.tsx` and `stats-screen.tsx`: display excluded-currency callouts, unsynced local count badges, and an incomplete-cache notice when offline on an unfetched month.

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

```bash
git add -A
git commit --no-gpg-sign -m "feat(finance): exact decimal money math, confirmed-only paginated reporting, and FX validation"
```

---

### Task 5 (PR 3B): Accounts, Persistent Categories, Transaction Detail, Offline Receipts & Draft Picker (Items 10, 14, 15, 17, 18, 20, 23, 29, 30, 32, 40)

**Branch:** `feat/core-workflows`

**Files:**
- Create: `supabase/migrations/20261204001300_accounts_categories_and_receipts.sql`
- Modify: `src/contracts/backend.ts`
- Modify: `src/contracts/database.ts`
- Modify: `src/constants/categories.ts`
- Modify: `src/services/supabase/workspace-service.ts`
- Modify: `src/context/workspace-context.tsx`
- Create: `src/components/finance/account-manager-sheet.tsx`
- Create: `src/components/finance/transaction-detail-sheet.tsx`
- Modify: `src/components/ui/category-editor.tsx`
- Modify: `src/services/attachments/receipt-file-service.ts`
- Modify: `src/features/transactions/offline-queue.ts`
- Modify: `src/screens/dashboard/home-screen.tsx`
- Modify: `src/screens/dashboard/calendar-screen.tsx`
- Modify: `src/screens/drafts/draft-review-screen.tsx`
- Modify: `src/screens/profile/profile-screen.tsx`
- Test: `tests/backend/accounts-categories-receipts.test.mjs`
- Test: `tests/backend/production-preview-guard.test.mjs`

**Interfaces:**
- Produces:
  - Migration adding `workspace_categories` table + `create_financial_account` / `update_financial_account` / `archive_financial_account` / `upsert_workspace_category` RPCs (including `opening_balance` on `financial_accounts` & `'uncategorized'` category fallback)
  - `TransactionDetailSheet` supporting edit, soft-delete, undo (`restore`), source badge (`#10/#18`), and embedded `ReceiptSheet` (`#30`)
  - Offline-staged receipt metadata persisted inside `App` private document directory + linked to `PendingCreate` (`#29`) and uploaded automatically once synced

- [ ] **Step 1: Write failing tests for account/category contracts, production preview guard (`#40`), and offline receipt retry**

Create `tests/backend/production-preview-guard.test.mjs`:

```js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveRuntimeEnv } from "../../src/config/runtime.ts";

test("production builds strictly forbid preview/fixture mode even if preview flag is passed", () => {
  const resolved = resolveRuntimeEnv({
    EXPO_PUBLIC_APP_ENV: "production",
    EXPO_PUBLIC_UI_PREVIEW: "1",
    EXPO_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    EXPO_PUBLIC_SUPABASE_KEY: "anon-key",
  });
  assert.equal(resolved.uiPreviewEnabled, false);
});

test("profile screen displays real app version instead of hardcoded placeholder", async () => {
  const profileSource = await readFile(
    new URL("../../src/screens/profile/profile-screen.tsx", import.meta.url),
    "utf8",
  );
  assert.match(profileSource, /Constants\.expoConfig\?\.version|app\.json/);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/production-preview-guard.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement migration, account/category workflows, TransactionDetailSheet, draft category picker, offline receipt staging, and multi-month search**

Key specifics:
- `20261204001300_accounts_categories_and_receipts.sql`: adds `opening_balance numeric(12,2) not null default 0` on `public.financial_accounts`; creates `public.workspace_categories` (`workspace_id`, `category_id`, `type`, `label`, `icon_name`, `archived_at`) with RLS & RPCs; ensures `"uncategorized"` is always valid.
- `WorkspaceContext`: tracks `selectedAccountId`, persists selection per `(userId, workspaceId)`, exposes `createAccount`, `updateAccount`, `archiveAccount`, and `categories`.
- `home-screen.tsx`: user picks any active account (`#15`), attaches a receipt copied into `FileSystem.documentDirectory/staged-receipts/<tempId>/` so offline creation preserves the attachment cleanly until `sync-service.ts` uploads it after `createTransaction` resolves `saved.id` (`#29`).
- `calendar-screen.tsx`: tapping any row opens `TransactionDetailSheet` (`#14`, `#30`) with edit / delete / undo and receipt vault; adds multi-month date-range query + account filter (`#20`) and source pill (`#10`, `#18`).
- `draft-review-screen.tsx`: replaces free-text `category_key` field with interactive category picker chips (`#23`).
- `src/config/runtime.ts`: enforces `uiPreviewEnabled = appEnv !== "production" && envPreviewFlag === "1"` (`#40`).

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 5**

```bash
git add -A
git commit --no-gpg-sign -m "feat(workflows): accounts, persistent categories, transaction detail, offline receipts, and multi-month search"
```

---

### Task 6 (PR 3C): Forgot-Password Links & Re-Authenticated Password Change (Items 5, 6)

**Branch:** `fix/auth-recovery`

**Files:**
- Create: `src/features/auth/recovery-links.ts`
- Modify: `src/screens/auth/forgot-password-screen.tsx`
- Modify: `src/screens/auth/update-password-screen.tsx`
- Modify: `src/screens/profile/profile-screen.tsx`
- Modify: `src/app/update-password.tsx`
- Test: `tests/backend/auth-recovery.test.mjs`

**Interfaces:**
- Produces: `parseRecoveryDeepLink(url)` handling cold/warm Supabase `#access_token=...&type=recovery` and error `?error_code=otp_expired` states, and `verifyCurrentPasswordAndChange({ email, currentPassword, newPassword })` requiring re-authentication for signed-in password changes (`#6`)

- [ ] **Step 1: Write failing tests for recovery URL parsing, expired tokens, and authenticated password re-auth**

Create `tests/backend/auth-recovery.test.mjs` testing `parseRecoveryDeepLink` on valid `#access_token`, expired `error=access_denied&error_code=otp_expired`, and `changePasswordWithReauth` rejecting wrong current password before calling `updatePassword`.

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/auth-recovery.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement recovery deep-link parsing + expired link recovery UX + current-password verification modal in Profile**

Separate recovery-session token updates (`update-password-screen.tsx`) from logged-in Profile password changes (`profile-screen.tsx` verifies current password via `signInWithPassword` before `supabaseUpdatePassword`).

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 6**

```bash
git add -A
git commit --no-gpg-sign -m "fix(auth): cold/warm password recovery links and re-authenticated password changes"
```

---

# PART III — PHASE 4: GOOGLE PLAY READINESS (PR 4A)

---

### Task 7 (PR 4A): Account Deletion, Privacy Controls, Stub Hiding & Permission Audit (Items 3, 31, 33, 35, 37, 39)

**Branch:** `chore/play-readiness`

**Files:**
- Create: `supabase/migrations/20261205001400_account_deletion_audit.sql`
- Create: `supabase/functions/delete-account/index.ts`
- Create: `docs/legal/PRIVACY_POLICY.md`
- Create: `docs/legal/ACCOUNT_DELETION.md`
- Create: `docs/deployment/PLAY_DATA_SAFETY.md`
- Modify: `src/services/supabase/auth-service.ts`
- Modify: `src/screens/profile/profile-screen.tsx`
- Modify: `supabase/functions/receipt-orphan-cleanup/index.ts` (staging dry-run/verify hardening if needed)
- Test: `tests/backend/play-readiness.test.mjs`

**Interfaces:**
- Produces:
  - Authenticated Edge Function `delete-account` verifying JWT + password/recent auth confirmation, deleting Storage objects (`transaction-receipts`), channel links, drafts, attachments, transactions, goals, workspaces, and `auth.admin.deleteUser(userId)`
  - Clean Profile UI hiding `#33` (profile photo picker), `#35` (fake notification switches), `#39` (WhatsApp stub), and exposing in-app Delete Account + Privacy Policy + Web Deletion link (`#37`)

- [ ] **Step 1: Write failing tests verifying stubs hidden, account deletion checks, and zero forbidden Android permissions**

Create `tests/backend/play-readiness.test.mjs` asserting:
- `profile-screen.tsx` no longer renders `"WhatsApp"`, photo picker preview (`#33`), or the 4 fake notification switches (`#35`).
- `app.json` and any `android/app/src/main/AndroidManifest.xml` (if generated) never contain `READ_SMS`, `RECEIVE_SMS`, `BIND_NOTIFICATION_LISTENER_SERVICE`, or `SYSTEM_ALERT_WINDOW`.
- `delete-account/index.ts` checks `Authorization` JWT, verifies user re-auth / confirmation, purges owned DB & Storage records cleanly, and does not accept arbitrary `user_id` from request body.

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/play-readiness.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement `delete-account` Edge Function, Profile deletion flow, stub removal, and legal/Data safety docs**

Include clean local cleanup on account deletion (`AsyncStorage` keys for deleted user + `staged-receipts/` cleanup + `queryClient.clear()` + `signOut()`). Verify `receipt-orphan-cleanup` schedule configuration checklist in `docs/deployment/PLAY_DATA_SAFETY.md`.

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 7**

```bash
git add -A
git commit --no-gpg-sign -m "feat(play): in-app account deletion, privacy docs, and hide unimplemented stubs"
```

---

# PART IV — PHASE 5: STATEMENT IMPORT & SMART DASHBOARD (PRs 5A–5C)

> **Gate check before starting Part IV:** Tasks 1–6 (Phase 2 & Phase 3 financial/account gates) MUST be merged and green on `master` (per item `58`).

---

### Task 8 (PR 5A): Deterministic Bank Statement Import Schema, Parsers & Deduplication (Items 46–51, 57–59)

**Branch:** `feat/statement-import-engine`

**Files:**
- Create: `supabase/migrations/20261206001500_statement_imports.sql`
- Modify: `src/contracts/backend.ts`
- Modify: `src/contracts/database.ts`
- Create: `src/features/imports/structured-parser.ts` (CSV & XLSX table extraction; cells treated as plain strings/numbers — zero formula/macro execution)
- Create: `src/features/imports/pdf-parser.ts` (text-with-position deterministic extractor — no AI, encrypted/scanned PDFs fail into explicit manual/unsupported state)
- Create: `src/features/imports/normalizer.ts` (multi-format dates, `Dr`/`Cr`, parentheses negatives, commas, exact minor-unit decimal math, running balance check `prev + credit - debit == next`)
- Create: `src/features/imports/deduplication.ts` (1-to-1 matching `Matched | Probable match | New | Conflict`, stable occurrence-aware fingerprint)
- Create: `src/services/supabase/import-service.ts`
- Test: `tests/backend/statement-import-parser.test.mjs` (using synthetic redacted CSV/XLSX/PDF fixtures)

**Interfaces:**
- Produces:
  - Migration adding `'statement_import'` to allowed `transactions.source`, tables `statement_imports`, `statement_import_rows`, `bank_statement_templates`, `category_rules`, `reconciliation_links`, private `statement-imports` bucket, and scoped SHA-256 uniqueness `(user_id, account_id, file_hash)`
  - Pure pipeline `parseAndMatchStatement({ bytes, mimeType, accountId, currencyCode, existingTransactions, template })`

- [ ] **Step 1: Write failing tests covering CSV/Excel formula injection, text-PDF multi-page headers, balance mismatch detection, overlapping statements, and identical-amount legitimate duplicates**

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/statement-import-parser.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement additive migration `20261206001500_statement_imports.sql`, pure Layer 1/2 parsers, normalizer, balance self-checker, and 1-to-1 matcher**

Add lightweight audited pure-JS dependencies only if needed after licence/Expo compatibility verification (e.g., evaluate XLSX/PDF text extraction compatibility with RN/Hermes & Edge Functions). Encrypt/store files privately only during parse unless user cancels/deletes; remove source file post-parse by default per item `57`.

- [ ] **Step 4: Verify tsc, lint, tests**

Run: `pnpm exec tsc --noEmit && pnpm lint && pnpm test:backend`
Expected: PASS.

- [ ] **Step 5: Commit Task 8**

```bash
git add -A
git commit --no-gpg-sign -m "feat(imports): statement import schema, Layer 1/2 deterministic parsers, and dedup engine"
```

---

### Task 9 (PR 5B): Statement Review UI, Rule Categorizer, Atomic Batch Commit/Undo & Reconciliation (Items 52–56)

**Branch:** `feat/statement-import-ui`

**Files:**
- Create: `supabase/migrations/20261207001600_statement_import_commit_undo.sql` (`commit_statement_import`, `undo_statement_import` RPCs)
- Create: `src/features/imports/category-rules.ts`
- Create: `src/hooks/use-statement-imports.ts`
- Create: `src/screens/imports/statement-import-screen.tsx`
- Create: `src/screens/imports/reconciliation-screen.tsx`
- Create: `src/app/imports.tsx`
- Create: `src/app/reconciliation.tsx`
- Test: `tests/backend/statement-import-commit.test.mjs`

**Interfaces:**
- Consumes: Task 8 migration/parsers + existing `mutate_transaction` & `transactions`
- Produces:
  - `commit_statement_import(p_import_id uuid, p_workspace_id uuid, p_idempotency_key text)` locking `statement_imports` `for update`, inserting approved `new` rows via `mutate_transaction` with `source = 'statement_import'`, linking `reconciliation_links` (`matched` pre-existing rows untouched), atomic single-transaction semantics
  - `undo_statement_import(p_import_id uuid)` removing ONLY `statement_import`-created rows cleanly while unlinking/preserving manually entered matched entries
  - Rule-only categorizer + Review screen (block 1-click acceptance of unverified `probable`/`conflict`/`balance_failed` rows) + Transfer hint UI (`#56`, held cleanly if transfer exclusion cannot be represented without corrupting totals)

- [ ] **Step 1: Write failing tests for batch commit idempotency on timeout, undo preserving manual matched entries, rule precedence over learned categories, and refusal to bulk-accept ambiguous rows**

- [ ] **Step 2: Run test to verify failure**

- [ ] **Step 3: Implement `20261207001600_statement_import_commit_undo.sql`, categorizer, hooks, and Review/Reconciliation screens**

- [ ] **Step 4: Verify tsc, lint, tests**

- [ ] **Step 5: Commit Task 9**

```bash
git add -A
git commit --no-gpg-sign -m "feat(imports): atomic statement commit/undo RPCs, rule categorizer, and review UI"
```

---

### Task 10 (PR 5C): Deterministic Smart Dashboard Analytics (Items 60–66)

**Branch:** `feat/smart-dashboard`

**Files:**
- Create: `src/features/transactions/smart-dashboard.ts`
- Modify: `src/screens/dashboard/stats-screen.tsx`
- Test: `tests/backend/smart-dashboard.test.mjs`

**Interfaces:**
- Produces: `buildSmartDashboardMetrics({ transactions, reconciledIds, openingBalance, baseCurrencyCode, periodMonth, now })` returning exact confirmed-only metrics (`categoryMoM`, `topMerchants`, `recurringBills`, `unusualTransactions`, `dailySpendAndRunway`, `incomeVsSpendTrend`, `reconciliationHealth`) with explicit `null`/coverage flags when history or balance is missing

- [ ] **Step 1: Write failing tests for zero-baseline MoM %, normalized merchant grouping, recurring cadence detection, outlier thresholds, unavailable cash runway, and reconciliation coverage**

- [ ] **Step 2: Run test to verify failure**

- [ ] **Step 3: Implement `smart-dashboard.ts` using `src/utils/money.ts` and render metrics clearly in `stats-screen.tsx`**

- [ ] **Step 4: Verify tsc, lint, tests**

- [ ] **Step 5: Commit Task 10**

```bash
git add -A
git commit --no-gpg-sign -m "feat(insights): deterministic smart dashboard analytics with confirmed-only scope"
```

---

# PART V — PHASE 6: LOCAL REMINDERS, TODAY CARD & TELEGRAM COMMANDS (PRs 6A–6B)

---

### Task 11 (PR 6A): Opt-In Local Reminders & Home Today Card (Items 41–44)

**Branch:** `feat/reminders-and-today`

**Files:**
- Modify: `package.json` & `app.json` (add `expo-notifications`, no SMS or notification-listener permissions)
- Create: `src/features/reminders/reminder-scheduler.ts`
- Modify: `src/screens/dashboard/home-screen.tsx` (Today card `#43`)
- Modify: `src/screens/profile/profile-screen.tsx` (real opt-in Reminder settings `#44`)
- Modify: `src/screens/goals/goals-screen.tsx` (per-goal cadence override `#42`)
- Test: `tests/backend/reminders.test.mjs`

**Interfaces:**
- Produces:
  - Pure scheduler planning `computeReminderSchedule({ preferences, goals, todayConfirmedTxCount, timezone, now })` computing generic copy (`"Remember to log today's spending"` — zero amounts on lock screen), daily skip if already logged today, goal intervals (`<=1m: weekly`, `1-3m: biweekly`, `3-12m: monthly`, `>12m: quarterly`), off by default
  - `calcTodaySummary(transactions, baseCurrencyCode, localDateKey)` for Home's Today card

- [ ] **Step 1: Write failing tests for generic privacy-safe copy, skip-if-logged-today, goal duration cadences, denied permission handling, and Today card confirmed totals**

- [ ] **Step 2: Run test to verify failure**

- [ ] **Step 3: Implement `reminder-scheduler.ts`, install/wire `expo-notifications` guarded gracefully in Expo Go / web, add Today card, and replace hidden notification settings with opt-in controls**

- [ ] **Step 4: Verify tsc, lint, tests**

- [ ] **Step 5: Commit Task 11**

```bash
git add -A
git commit --no-gpg-sign -m "feat(reminders): opt-in local notifications, goal cadence controls, and Today card"
```

---

### Task 12 (PR 6B): Extended Telegram Webhook Commands (Item 45)

**Branch:** `feat/telegram-commands`

**Files:**
- Create: `supabase/migrations/20261208001700_telegram_undo_command.sql` (authenticated/service_role atomic undo RPC for last eligible `source = 'telegram'` transaction)
- Modify: `supabase/functions/telegram-webhook/handler.ts`
- Modify: `supabase/functions/telegram-webhook/index.ts`
- Test: `tests/backend/telegram-commands.test.mjs`

**Interfaces:**
- Produces: Support for `/today`, `/week`, `/month`, `/recent`, `/undo` (with inline confirmation callback for last active Telegram-sourced transaction owned by that linked account), `/category <name>` in `handler.ts`

- [ ] **Step 1: Write failing tests covering `/today`, `/week`, `/month`, `/recent`, `/category <name>`, `/undo` scoping (never undoing another user's or `mobile_app` entry), duplicate update idempotency, and confirmation prompt**

- [ ] **Step 2: Run test to verify failure**

- [ ] **Step 3: Implement `20261208001700_telegram_undo_command.sql` and command handlers in `supabase/functions/telegram-webhook/handler.ts` + `index.ts`**

- [ ] **Step 4: Verify tsc, lint, tests (including existing `tests/backend/telegram-*.test.mjs` and `chat-confirmation.test.mjs`)**

- [ ] **Step 5: Commit Task 12**

```bash
git add -A
git commit --no-gpg-sign -m "feat(telegram): /today, /week, /month, /recent, /category, and scoped /undo commands"
```

---

## Release Checklist After Task 12

- Run full CI suite (`pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm test:backend`, web export check from `.github/workflows/quality.yml`).
- Push all forward migrations (`20261201001000` through `20261208001700`) to staging Supabase and run live Postgres RPC, RLS, concurrency, timeout, and Edge Function integration checks.
- Verify Android dev/release build on physical hardware: SecureStore + Biometrics fail-closed behavior, offline queue kill-and-relaunch durability, receipt upload retry, local notification scheduling/denial, Android manifest permission diff (`no READ_SMS/RECEIVE_SMS/NotificationListener`), and Play Data safety alignment.
- Keep **Phase 7 Later (`67–69`)** (full budgets/transfers/global search, Layer 3 OCR / Layer 4 opt-in statement AI, major RN upgrades) out of this release unless separately approved.
