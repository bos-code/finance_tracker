# Google Play Data Safety, Permission Audit & Cleanup Verification

This document maps Finance Tracker (`com.johndera.financetracker`) to the Google Play Console **Data Safety** form, **App Permissions** audit, and **Orphan Cleanup** staging gate.

---

## 1. Android Permission Audit

### Forbidden Capture Permissions (Strictly Absent)
Finance Tracker **does not** declare, request, or use any automated financial capture permissions:

| Permission / Capability | Status | Verification Source |
| --- | --- | --- |
| `android.permission.READ_SMS` | **Not present** | `app.json` & `tests/backend/play-readiness.test.mjs` |
| `android.permission.RECEIVE_SMS` | **Not present** | `app.json` & `tests/backend/play-readiness.test.mjs` |
| `BIND_NOTIFICATION_LISTENER_SERVICE` | **Not present** | `app.json` & `tests/backend/play-readiness.test.mjs` |
| `SYSTEM_ALERT_WINDOW` | **Not present** | `app.json` & `tests/backend/play-readiness.test.mjs` |

### Active Expo Plugins & Capabilities (`app.json`)
- `expo-router`: Navigation and password-recovery deep-link scheme (`financetracker://`).
- `expo-font` / `expo-splash-screen`: Bundled typography and launch chrome.
- `expo-secure-store`: Native OS SecureStore for optional device-local App Lock PIN.
- `@react-native-community/datetimepicker`: Local date selection for transactions/goals.
- `expo-web-browser`: External link handling (privacy policy / web deletion / Telegram).
- Document/file selection (`expo-document-picker` / `expo-file-system`): User-initiated receipt uploads only (PDF, JPEG, PNG, WebP up to 10 MB).

---

## 2. Google Play Data Safety Form Answers

### High-level declarations
- **Does your app collect or share any of the required user data types?** Yes (collects account, financial, and user-uploaded receipt data to provide core app functionality).
- **Is all of the user data collected by your app encrypted in transit?** Yes (HTTPS / TLS to Supabase and optional Gemini API when opted in).
- **Do you provide a way for users to request that their data be deleted?** Yes:
  - In-app deletion: **Profile → Session → Delete account** (`delete-account` Edge Function).
  - External web deletion URL: Host `docs/legal/ACCOUNT_DELETION.md` and configure `EXPO_PUBLIC_ACCOUNT_DELETION_URL`.
  - Privacy Policy URL: Host `docs/legal/PRIVACY_POLICY.md` and configure `EXPO_PUBLIC_PRIVACY_POLICY_URL`.

### Data types collected

| Category | Play Data Type | Collected | Shared | Purpose | Notes |
| --- | --- | --- | --- | --- | --- |
| Personal info | Email address | Yes | No | App functionality, Account management | Supabase Auth login & password recovery |
| Personal info | Name | Yes | No | App functionality, Account management | Profile display name (`public.profiles`) |
| Financial info | Purchase / transaction history & budgets | Yes | No | App functionality | User-entered transactions, accounts, drafts, savings goals |
| Photos & videos / Files & docs | User-uploaded receipt images & PDFs | Yes | Only if Telegram `/ai on` is opted in | App functionality | Stored privately in `transaction-receipts`; viewed via 60s signed URLs |
| App interactions / Optional AI | Telegram chat messages & receipt photos | Optional (opt-in) | Google Gemini API (only after `/ai on`) | App functionality | Disabled by default (`ai_assist_enabled = false`); single message + category names only |
| Identifiers | User ID / Optional Telegram ID | Yes | No | Account management, Fraud prevention | Supabase UUID; optional Telegram user/chat ID when linked |

> **No third-party sharing for advertising or analytics tracking:** Data is never sold or shared with ad networks or data brokers.

---

## 3. Hidden / Unimplemented Stubs Checklist

Before Play submission, verify via `tests/backend/play-readiness.test.mjs` and manual inspection:
- [x] WhatsApp integration stub is not rendered in Profile (`#39`).
- [x] Preview-only profile photo picker is not rendered in Profile (`#33`).
- [x] Non-persistent 4 preview Notification switches are removed from Profile (`#35`).
- [x] Production builds keep `EXPO_PUBLIC_UI_PREVIEW=0` (`#40`).
- [x] In-app **Delete account**, **Privacy Policy**, and **Web deletion guide** flows are accessible from Profile (`#3`, `#37`).

---

## 4. `receipt-orphan-cleanup` Staging Verification & Scheduling (Item 31)

`supabase/functions/receipt-orphan-cleanup/index.ts` removes:
1. Stale `transaction_attachments` in `pending`, `uploading`, or `failed` state older than **7 days** (`RETENTION_DAYS = 7`), capped at **100** rows per run (`BATCH_SIZE = 100`), deleting the Storage object in `transaction-receipts` **before** deleting the DB row.
2. Unattached `draft_receipts` whose Telegram draft was deleted (`draft_id is null`) or expired (`transaction_drafts.expires_at < now`), again deleting the private Storage file **before** the DB row.

### Staging Verification Steps
1. Apply migrations through `20261205001400_account_deletion_audit.sql` to staging/development Supabase.
2. Deploy `receipt-orphan-cleanup` and `delete-account`:
   ```bash
   supabase functions deploy receipt-orphan-cleanup --no-verify-jwt
   supabase functions deploy delete-account
   ```
3. Set server-only secret in Supabase Edge Function environment (never `EXPO_PUBLIC_*`):
   ```bash
   supabase secrets set RECEIPT_CLEANUP_SECRET="<strong-random-secret>"
   ```
4. **Dry-run check (non-destructive):**
   ```bash
   curl -X POST "https://<project-ref>.supabase.co/functions/v1/receipt-orphan-cleanup?dry_run=true" \
     -H "x-cleanup-secret: <strong-random-secret>"
   ```
   Confirm HTTP `200` with `"dry_run": true`, `inspected`, and `photos_inspected` counts without removing active/uploaded receipts.
5. **Live staging run:**
   Seed one synthetic `pending` attachment older than 7 days and one `uploaded` attachment, invoke without `?dry_run=true`, and verify:
   - Unauthorized requests (missing/wrong `x-cleanup-secret`) return `401`.
   - Only the stale orphan object and row are deleted (`removed: 1, failed: 0`); the `uploaded` attachment and object remain untouched.
6. **Schedule daily cron** (only after staging dry-run and live test pass) using `pg_cron` + `pg_net` or an external scheduler calling `POST` with `x-cleanup-secret` once per day.
7. **Account deletion staging check:**
   - Sign in as a test user, upload a receipt, link Telegram (if configured), create a transaction and goal, then run **Delete account** in Profile.
   - Verify HTTP `200` from `delete-account`, verify Storage prefix `<user_id>/` is empty, verify `purge_user_account_data` returned expected row counts, verify `account_deletion_audit` logged only a 64-char SHA-256 hash, verify `auth.users` no longer contains the user, and verify local device caches/SecureStore PIN are cleared.
