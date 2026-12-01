# Finance Tracker Standalone Backend (PXXL / Node 24)

Standalone Hono + `pg-boss` service replacing Supabase Edge Functions (`telegram-webhook`, `receipt-orphan-cleanup`, `delete-account`) while keeping Supabase Auth, Postgres RLS + RPCs, and Storage buckets (`transaction-receipts`, `statement-imports`).

## Endpoints

- `GET /health` -> `200 { "ok": true, "service": "finance-tracker-backend" }`
- `POST /account/delete` -> Requires user `Authorization: Bearer <jwt>` + `{ "password": "..." }`. Clears both `transaction-receipts` and `statement-imports` user objects, purges Postgres data via `purge_user_account_data`, and deletes the Supabase Auth user.
- `POST /webhooks/telegram` -> Verifies `x-telegram-bot-api-secret-token` with SHA-256 constant-time comparison. Enqueues into `pg-boss` (`telegram.process-update`) when `DATABASE_URL` is set, or processes inline otherwise.
- `POST /jobs/cleanup?dry_run=true` -> Verifies `Authorization: Bearer <CRON_SECRET_TOKEN>` or `x-cleanup-secret`. Drains all orphan receipts, expired/unattached draft receipts, and `source_retained = false` statement files older than 7 days in 100-row batches (`CLEANUP_MAX_LOOPS = 100`).

## Local Run (from repo root or `server/`)

```bash
cd server
pnpm install --ignore-workspace
HOST=0.0.0.0 PORT=3000 pnpm start
```

## PXXL Deployment (`pxxl.toml` + `Dockerfile`)

1. Apply database migration `supabase/migrations/20261209001800_purge_statement_imports_on_delete.sql` to your Supabase project (`supabase db push`).
2. Create a PXXL **Web Service** linked to this repository (builds from root `Dockerfile`, listens on `0.0.0.0:$PORT`, default `3000`).
3. Set PXXL environment variables:
   - Required: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `CRON_SECRET_TOKEN`
   - Optional: `DATABASE_URL` (enables `pg-boss` background jobs + internal daily `0 2 * * *` cleanup), `DISABLE_INTERNAL_CRON=1` (when using PXXL Cron Jobs), `GEMINI_MODEL`, `GEMINI_DAILY_USER_LIMIT`, `GEMINI_DAILY_GLOBAL_LIMIT`
4. Optional external PXXL Cron Job (Plus/Pro): `0 2 * * *` -> `POST https://<your-pxxl-domain>/jobs/cleanup` with `Authorization: Bearer $CRON_SECRET_TOKEN`.
5. Update Telegram webhook URL to `https://<your-pxxl-domain>/webhooks/telegram` with your `TELEGRAM_WEBHOOK_SECRET`.
6. Set `EXPO_PUBLIC_BACKEND_URL=https://<your-pxxl-domain>` in EAS / Expo build env so account deletion hits `POST /account/delete`.
