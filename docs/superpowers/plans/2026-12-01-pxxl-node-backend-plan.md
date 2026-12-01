# PXXL Node.js 24 Backend Service Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and package a standalone **Node.js 24 LTS + Hono + `pg-boss`** backend service (`server/`) for **PXXL (`pxxl.app`)** that replaces Supabase Edge Functions (`telegram-webhook`, `receipt-orphan-cleanup`, `delete-account`), removes Deno/Edge timeout & batch-size limits, fixes the Phase 4/5 `statement_imports` account-deletion FK + bucket gap, and keeps Supabase solely for Auth, Postgres (RLS + ACID RPCs), and Storage.

**Architecture:** `server/` imports our existing pure TypeScript handlers (`supabase/functions/telegram-webhook/handler.ts`, `supabase/functions/delete-account/handler.ts`) and shared pure domain modules (`src/contracts/**`, `src/constants/**`, `src/features/**`) directly under Node 24—eliminating Deno import maps and dual-language drift. Incoming HTTP traffic runs through Hono (`0.0.0.0:$PORT`); Telegram webhooks verify the shared secret and either enqueue into Postgres-backed `pg-boss` (returning `200 OK` immediately when `DATABASE_URL` is configured) or run synchronously when Postgres direct connection is omitted; scheduled cleanup loops until every expired/orphan storage object and metadata row is cleared; and the Expo app sends authenticated account deletions to `EXPO_PUBLIC_BACKEND_URL/account/delete` (falling back cleanly to the Edge Function only if unset).

**Tech Stack:** Node.js 24 LTS (`--experimental-strip-types`), `hono`, `@hono/node-server`, `@supabase/supabase-js` (`^2.99.1`), `pg-boss` (Postgres-backed queue/cron; zero Redis), Docker (`node:24-alpine`), `pxxl.toml`.

**Spec:** PXXL + Supabase architecture discussion + cross-phase account deletion audit (`20261205001400_account_deletion_audit.sql` & `20261206001500_statement_imports.sql`).

## Global Constraints

- **Forward-only SQL migrations:** Never modify deployed migrations (`20260803000100` through `20261208001700`). Add `supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql` to update `purge_user_account_data(uuid)`.
- **Keep multi-step ledger writes in Postgres RPCs:** Keep `mutate_transaction`, `confirm_transaction_draft`, `contribute_to_goal`, `commit_statement_import`, `undo_statement_import`, `telegram_confirm_draft`, `telegram_undo_last_transaction`, and `purge_user_account_data` inside Supabase Postgres.
- **No Expo bloat inside PXXL container:** `server/package.json` holds ONLY backend dependencies (`hono`, `@hono/node-server`, `@supabase/supabase-js`, `pg-boss`); root `Dockerfile` copies only `server/` and pure shared TS directories (`src/contracts`, `src/constants`, `src/features`, `src/utils`, `supabase/functions/**/handler.ts`, `assistant.ts`). Never copy Expo UI screens or root `node_modules` into the container.
- **Bind `0.0.0.0:$PORT`:** PXXL requires Web Services to bind `0.0.0.0` on `process.env.PORT`.
- **Keep existing tests green:** All 402 existing tests in `tests/backend/*.test.mjs`, `pnpm exec tsc --noEmit`, and `pnpm lint` must remain green; do not break Edge Function `handler.ts` exports used by existing tests.
- **Commit flag:** Use `git commit --no-gpg-sign`.

---

## File Map

- Create: `supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql` (fixes `statement_imports` `ON DELETE RESTRICT` + deletes Phase 3/5 tables safely before `financial_accounts` & `workspaces`)
- Create: `server/package.json` & `server/tsconfig.json`
- Create: `server/src/env.ts` (typed env loader & PXXL `PORT`/`HOST` config)
- Create: `server/src/storage.ts` (shared paginated Storage prefix listing & multi-bucket removal across `"transaction-receipts"` + `"statement-imports"`)
- Create: `server/src/delete-account-adapter.ts` (wires `handleDeleteAccountRequest` to `@supabase/supabase-js` + multi-bucket removal + `purge_user_account_data`)
- Create: `server/src/telegram-adapter.ts` (Node port of `ChannelStore`, `ReceiptPort`, `createAssistant` reusing `telegram-webhook/handler.ts` & `assistant.ts`)
- Create: `server/src/cleanup.ts` (full-drain orphan cleanup across `transaction_attachments`, `draft_receipts`, and unretained temporary `statement-imports` files, supporting `dryRun`)
- Create: `server/src/jobs.ts` (optional Postgres-backed `pg-boss` queue + daily cron wrapper cleanly falling back to inline execution if `DATABASE_URL` is absent)
- Create: `server/src/app.ts` (Hono app factory exposing `GET /health`, `POST /account/delete`, `POST /webhooks/telegram`, `POST /jobs/cleanup`)
- Create: `server/src/index.ts` (HTTP server entrypoint binding `0.0.0.0:$PORT`, graceful `SIGTERM`/`SIGINT` shutdown)
- Create: `Dockerfile`, `.dockerignore`, `pxxl.toml`, `server/README.md`
- Modify: `src/config/runtime.ts` (export `BACKEND_URL` from `EXPO_PUBLIC_BACKEND_URL`)
- Modify: `src/services/supabase/auth-service.ts` (`supabaseDeleteAccount` posts to `${BACKEND_URL}/account/delete` when `BACKEND_URL` is configured, falling back to `functions.invoke` otherwise)
- Modify: `tests/backend/play-readiness.test.mjs` (verify updated `purge_user_account_data` deletes `statement_imports` before `financial_accounts`)
- Create: `tests/backend/server-api.test.mjs` (Hono route tests for `/health`, `/account/delete`, `/webhooks/telegram`, `/jobs/cleanup`, multi-bucket storage purge, full-drain cleanup pagination, secret comparison, and client `BACKEND_URL` routing)

---

### Task 1: Fix `purge_user_account_data` FK Ordering for Statement Imports & Custom Categories

**Files:**
- Create: `supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql`
- Modify: `tests/backend/play-readiness.test.mjs`

**Interfaces:**
- Consumes: `public.workspaces`, `public.financial_accounts`, `public.statement_imports`, `public.statement_import_commits`, `public.statement_import_rows`, `public.reconciliation_links`, `public.bank_statement_templates`, `public.category_rules`, `public.workspace_categories`
- Produces: Updated `public.purge_user_account_data(p_user_id uuid) returns jsonb` safe across all Phase 1–6 tables

- [ ] **Step 1: Add failing test asserting `purge_user_account_data` deletes statement-import & category tables before `financial_accounts`**

Append to `tests/backend/play-readiness.test.mjs`:

```js
test("forward migration updates purge_user_account_data to erase statement imports before financial_accounts", async () => {
  const migration = await readRepoFile(
    "supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql",
  );
  assert.match(migration, /create or replace function public\.purge_user_account_data\(/i);
  assert.match(migration, /set search_path = ''/i);
  assert.match(migration, /statement_import_commits/i);
  assert.match(migration, /reconciliation_links/i);
  assert.match(migration, /statement_import_rows/i);
  assert.match(migration, /statement_imports/i);
  assert.match(migration, /bank_statement_templates/i);
  assert.match(migration, /category_rules/i);
  assert.match(migration, /workspace_categories/i);

  const importsIdx = migration.indexOf("public.statement_imports");
  const accountsIdx = migration.indexOf("public.financial_accounts");
  assert.ok(importsIdx > 0 && accountsIdx > importsIdx);
  assert.match(migration, /grant execute on function public\.purge_user_account_data\(uuid\)\s+to service_role;/i);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/play-readiness.test.mjs`
Expected: FAIL (`ENOENT` on `20261209001800_purge_statement_imports_on_delete.sql`).

- [ ] **Step 3: Write `supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql`**

Create forward migration purging in exact FK-safe order (`statement_import_commits`, `reconciliation_links`, `statement_import_rows`, `statement_imports`, `bank_statement_templates`, `category_rules`, `workspace_categories`, `goal_contributions`, `goals`, `transaction_attachments`, `draft_receipts`, `telegram_held_receipt_photos`, `transaction_drafts`, `transaction_mutations`, `transactions`, `financial_accounts`, `ai_usage`, `ai_assistant_usage`, `channel_link_codes`, `channel_connections`, `workspace_members`, `workspaces`, `profiles`) and recording the zero-PII SHA-256 digest in `public.account_deletion_audit`. Grant execute strictly to `service_role`.

- [ ] **Step 4: Run test to verify pass**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/play-readiness.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

```bash
git add supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql tests/backend/play-readiness.test.mjs
git commit --no-gpg-sign -m "fix(db): purge statement imports and workspace categories in purge_user_account_data"
```

---

### Task 2: Hono Server Core, Multi-Bucket Deletion, Full-Drain Cleanup & Node Telegram Adapter

**Files:**
- Create: `server/package.json`
- Create: `server/tsconfig.json`
- Create: `server/src/env.ts`
- Create: `server/src/storage.ts`
- Create: `server/src/delete-account-adapter.ts`
- Create: `server/src/telegram-adapter.ts`
- Create: `server/src/cleanup.ts`
- Create: `server/src/app.ts`
- Test: `tests/backend/server-api.test.mjs`

**Interfaces:**
- Consumes: `handleDeleteAccountRequest` (`supabase/functions/delete-account/handler.ts`), `handleTelegramUpdate` (`supabase/functions/telegram-webhook/handler.ts`), `createAssistant` (`supabase/functions/telegram-webhook/assistant.ts`), `@supabase/supabase-js`, `hono`
- Produces:
  - `createServerApp(deps)` returning a Hono instance with:
    - `GET /health`
    - `POST /account/delete` (clears BOTH `"transaction-receipts"` and `"statement-imports"`, then calls `purge_user_account_data` and `auth.admin.deleteUser`)
    - `POST /webhooks/telegram` (constant-time webhook secret verify; dispatches to inline runner or optional `enqueueTelegramUpdate(update)`)
    - `POST /jobs/cleanup` (`Authorization: Bearer <token>` or `x-cleanup-secret` verify; drains orphan `transaction_attachments`, expired/unlinked `draft_receipts`, and stale temporary `statement-imports` files across paginated loops until empty, honoring `?dry_run=true`)

- [ ] **Step 1: Initialize `server/package.json` & `server/tsconfig.json` and install `hono`, `@hono/node-server`, `pg-boss` cleanly inside `server/` (without touching root Expo `pnpm-lock.yaml` except if workspace-less standalone)**

Keep `server/` standalone (not an Expo dependency) so PXXL installs ONLY backend deps:
- `server/package.json`: `"type": "module"`, scripts `"build": "tsc -p tsconfig.json"`, `"start": "node --experimental-strip-types src/index.ts"` (or compiled `"node dist/server/src/index.js"`), dependencies `"@hono/node-server"`, `"@supabase/supabase-js": "^2.99.1"`, `"hono"`, `"pg-boss"`.
- Run `pnpm --dir server install` (or `npm --prefix server install` / Docker install) OR install cleanly in `server/node_modules`. Check that root `tests/backend/*.test.mjs` can import `hono` from `server/node_modules` OR install Hono once! Even cleaner: use `pnpm` `--ignore-workspace` inside `server/` so `server/pnpm-lock.yaml` is completely self-contained for PXXL `WORKDIR /app/server`.

- [ ] **Step 2: Write failing route & behavior tests in `tests/backend/server-api.test.mjs`**

Test with Hono `app.request(...)` using injected fakes:
1. `GET /health` returns `200` with `{ ok: true, service: "finance-tracker-backend" }`.
2. `POST /account/delete` rejects unauthenticated requests (`401`), enforces `delete-account` security rules, and removes objects from **both** `"transaction-receipts"` and `"statement-imports"` before DB purge.
3. `POST /webhooks/telegram` rejects invalid secret (`401`), returns `200` immediately when `enqueueTelegramUpdate` is supplied, and processes inline cleanly when queue is absent.
4. `POST /jobs/cleanup` rejects missing/wrong bearer token (`401`), processes multi-batch orphans (>100 records across multiple loop pages instead of capping at 100), removes expired unretained `"statement-imports"` files, and respects `?dry_run=true` without deleting anything.

- [ ] **Step 3: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/server-api.test.mjs`
Expected: FAIL (`server/src/app.ts` not found).

- [ ] **Step 4: Implement `server/src/{env,storage,delete-account-adapter,telegram-adapter,cleanup,app}.ts`**

Key implementation rules:
- Use Node Web Crypto (`crypto.subtle`) or `node:crypto` `timingSafeEqual` for constant-time secret verification (`x-telegram-bot-api-secret-token` & `CRON_SECRET_TOKEN` / `x-cleanup-secret`).
- In `cleanup.ts`: loop batched cleanup (`BATCH_SIZE = 100`, capped at a safe max iteration bound like `100` loops = 10,000 items per invocation to avoid infinite loops on persistent storage errors) removing storage before DB row deletion for:
  1. Failed/pending/uploading `transaction_attachments` older than `RETENTION_DAYS = 7`
  2. Deleted or expired unattached `draft_receipts`
  3. Unretained `statement_imports` older than `RETENTION_DAYS = 7` whose `storage_path IS NOT NULL AND source_retained = false` (deleting Storage file then setting `storage_path = null`).
- In `delete-account-adapter.ts`: list `transaction-receipts` paths (`transaction_attachments`, `draft_receipts`, `listBucketPrefixPaths(admin, "transaction-receipts", userId)`) AND `statement-imports` paths (`statement_imports`, `listBucketPrefixPaths(admin, "statement-imports", userId)`), remove by bucket, then execute `purge_user_account_data` RPC and `admin.auth.admin.deleteUser(userId)`.

- [ ] **Step 5: Run tests + typecheck**

Run:
```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/server-api.test.mjs
pnpm exec tsc --noEmit
```
Expected: PASS (`server-api.test.mjs` + root `tsc` both green).

- [ ] **Step 6: Commit Task 2**

```bash
git add server/ tests/backend/server-api.test.mjs
git commit --no-gpg-sign -m "feat(server): add Hono backend adapters, multi-bucket deletion, and full-drain cleanup"
```

---

### Task 3: `pg-boss` Worker, PXXL Packaging (`Dockerfile`, `pxxl.toml`), and Client `BACKEND_URL` Integration

**Files:**
- Create: `server/src/jobs.ts`
- Create: `server/src/index.ts`
- Create: `server/README.md`
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `pxxl.toml`
- Modify: `src/config/runtime.ts`
- Modify: `src/services/supabase/auth-service.ts`
- Modify: `tests/backend/server-api.test.mjs`

**Interfaces:**
- Produces:
  - `BACKEND_URL` (`resolveRuntimeEnv().backendUrl`) in `src/config/runtime.ts`
  - Updated `supabaseDeleteAccount(password)` routing to `${BACKEND_URL}/account/delete` when `BACKEND_URL` is defined, with clean fallback to Edge Function if `BACKEND_URL` is unset
  - Production `Dockerfile` + `pxxl.toml` configured for `0.0.0.0:$PORT`

- [ ] **Step 1: Add failing unit tests for client `BACKEND_URL` resolution and deletion routing**

Append to `tests/backend/server-api.test.mjs` verifying `resolveRuntimeEnv({ EXPO_PUBLIC_BACKEND_URL: "https://api.example.pxxl.app/" })` normalizes trailing slash cleanly (`backendUrl: "https://api.example.pxxl.app"`), and rejecting invalid non-http(s) backend URLs cleanly.

- [ ] **Step 2: Run test to verify failure**

Run: `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --test tests/backend/server-api.test.mjs`
Expected: FAIL (`backendUrl` missing on `ResolvedRuntimeEnv`).

- [ ] **Step 3: Implement `server/src/jobs.ts`, `server/src/index.ts`, Docker/PXXL configs, and client `BACKEND_URL` wiring**

- `server/src/jobs.ts`: if `env.DATABASE_URL` is present, initializes `PgBoss(env.DATABASE_URL)`, registers `telegram.process-update` queue worker calling `telegramAdapter.processUpdate(job.data)`, and schedules `cleanup.orphans` daily (`0 2 * * *`) unless `DISABLE_INTERNAL_CRON=1` (allowing PXXL Cron Jobs to trigger `POST /jobs/cleanup` explicitly on Plus/Pro plans without duplicate runs).
- `server/src/index.ts`: binds `@hono/node-server` `serve({ fetch: app.fetch, hostname: "0.0.0.0", port: env.PORT })` and hooks `SIGINT` / `SIGTERM` to stop `pg-boss` and HTTP server cleanly.
- `Dockerfile`: `FROM node:24-alpine`, sets `WORKDIR /app`, installs only `server/package.json` + `server/pnpm-lock.yaml` cleanly via `corepack enable pnpm && pnpm install --frozen-lockfile --prod`, copies `server/`, `src/contracts/`, `src/constants/`, `src/features/`, `src/utils/`, `supabase/functions/telegram-webhook/`, `supabase/functions/delete-account/`, exposes `3000`, `CMD ["node", "--experimental-strip-types", "server/src/index.ts"]`.
- `.dockerignore`: excludes `node_modules`, `.git`, `android`, `ios`, `.expo`, `docs`, `tests`.
- `pxxl.toml` & `server/README.md`: exact PXXL deployment env vars, health check path (`/health`), Telegram `setWebhook` command, and cron endpoint instructions.
- `src/config/runtime.ts` + `src/services/supabase/auth-service.ts`: add `BACKEND_URL` (`EXPO_PUBLIC_BACKEND_URL`, stripping trailing `/` cleanly) and update `supabaseDeleteAccount` to call `${BACKEND_URL}/account/delete` with the user's Supabase session access token when `BACKEND_URL` is set.

- [ ] **Step 4: Run full verification across root + server**

Run:
```bash
pnpm exec tsc --noEmit
pnpm lint
pnpm test:backend
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --experimental-strip-types --check server/src/index.ts
```
Expected: `TSC_EXIT=0`, `LINT_EXIT=0`, all backend + server tests passing (`402+`), and server entrypoint syntax/type check clean.

- [ ] **Step 5: Commit & open PR**

```bash
git add server/ Dockerfile .dockerignore pxxl.toml src/config/runtime.ts src/services/supabase/auth-service.ts tests/backend/server-api.test.mjs
git commit --no-gpg-sign -m "feat(server): add PXXL Node 24 Hono + pg-boss backend and client routing"
```
