# Finance Tracker Privacy Policy

**Effective date:** December 1, 2026  
**Developer:** Johndera  
**Application package:** `com.johndera.financetracker`

## 1. Overview

Finance Tracker is a personal finance application built with Expo / React Native and backed by Supabase (PostgreSQL, Auth, Storage, and Edge Functions). This policy describes exactly what data the application collects, how it is stored and protected, when optional third-party integrations are used, and how you can permanently delete your account and all associated data.

## 2. Data We Collect and Process

### 2.1 Account & Profile Data
- **Authentication:** Email address and password credentials managed by Supabase Auth.
- **Profile context (`public.profiles`):** Full name, signup country code, locale, and timezone used to suggest an initial display currency without changing it automatically when you travel.

### 2.2 Financial Workspace & Ledger Records
- **Workspaces & accounts (`public.workspaces`, `public.workspace_members`, `public.financial_accounts`):** Workspace name, base currency, currency detection source, and financial account metadata.
- **Transactions & mutations (`public.transactions`, `public.transaction_mutations`):** Transaction type (`Revenue` or `Expenditure`), amount, currency code, base currency code, exchange rate, category ID, optional note, local calendar date, source (`mobile_app`, `telegram`, etc.), revision number, and idempotency keys.
- **Goals (`public.goals`, `public.goal_contributions`):** Goal title, target amount, saved amount, currency, optional target date, optional notes, and contribution history.
- **Review drafts (`public.transaction_drafts`):** Unconfirmed transaction candidates created from manual or Telegram capture until you confirm or discard them.

### 2.3 Private Receipt Files & Metadata
- When you attach a receipt (PDF up to 25 pages, JPEG, PNG, or WebP, max 10 MB), the file is validated on-device by magic bytes and stored in the private Supabase Storage bucket `transaction-receipts` under your user prefix (`<user_id>/<workspace_id>/<attachment_id>/...`).
- Attachment metadata (`public.transaction_attachments`) records filename, MIME type, byte size, SHA-256 hash, upload status, and optional PDF page count.
- Private receipts are never served over public URLs; viewing uses short-lived (60-second) signed URLs authorized to your signed-in session.

### 2.4 Optional Telegram Integration
- Linking a Telegram account is strictly opt-in via a single-use, 10-minute link code stored only as a SHA-256 hash (`public.channel_link_codes`).
- When linked, `public.channel_connections` stores your Telegram user ID and chat ID alongside your Finance Tracker workspace ID.
- Inbound messages and receipt photos sent to the bot are stored as reviewable `transaction_drafts` and temporary `draft_receipts` until confirmed, discarded, or expired. You can revoke the connection at any time in Profile → Connections or by sending `/disconnect` in Telegram.

### 2.5 Optional Gemini AI Assistance (Telegram Only, Opt-In)
- AI parsing and `/ask` assistance in the Telegram bot are **disabled by default** (`ai_assist_enabled = false`).
- AI processing occurs only if you explicitly opt in by sending `/ai on` in Telegram and the server has `GEMINI_API_KEY` and `GEMINI_MODEL` configured.
- When enabled, only the single chat message text (or receipt image for extraction) and allowed category names are sent to the Google Gemini API—never your email, profile, account balances, or historical transaction ledger.
- Token counts and request outcomes are recorded in `public.ai_usage` for quota enforcement. You may disable AI assistance at any time by sending `/ai off`.

### 2.6 Device-Local Storage
- **Offline cache & sync queue (`AsyncStorage`):** Monthly transaction snapshots, workspace metadata, and queued offline operations are stored locally on your device, namespaced by your user ID.
- **App Lock (`expo-secure-store`):** If enabled on native iOS/Android, your 4-digit PIN and failed-attempt counters are stored locally in the operating system's secure store (`SecureStore`) and are never transmitted to backend servers.

## 3. Data We Do NOT Collect

- Finance Tracker **does not** request or use `READ_SMS`, `RECEIVE_SMS`, Android `BIND_NOTIFICATION_LISTENER_SERVICE`, or `SYSTEM_ALERT_WINDOW` permissions.
- Finance Tracker **does not** integrate third-party advertising SDKs, sell personal data, or share financial records with data brokers.

## 4. Data Security & Access Boundaries

- All user financial tables enforce PostgreSQL Row-Level Security (RLS) scoped to `auth.uid()` and workspace membership (`public.is_workspace_member`).
- Service-role keys, Telegram bot tokens, webhook secrets, and Gemini API keys remain strictly server-side inside Supabase Edge Function secrets and are never embedded in client builds.

## 5. Retention & Orphan Cleanup

- Active account data is retained while your account remains active.
- Stale incomplete receipt uploads (`pending`, `uploading`, or `failed` for 7+ days) and unattached/expired Telegram `draft_receipts` are automatically removed from private Storage and database metadata by the bounded `receipt-orphan-cleanup` Edge Function.

## 6. Your Rights & Permanent Deletion

You can permanently delete your account and all associated server and device data at any time:
- **In the app:** Open **Profile → Session → Delete account** (or **Profile → Data controls → Delete account**), verify your current password, and confirm `DELETE`.
- **Outside the app:** Follow the web deletion procedure documented in `docs/legal/ACCOUNT_DELETION.md`.
- Upon confirmed deletion, Finance Tracker deletes your private receipt files in `transaction-receipts`, purges your database rows via `purge_user_account_data`, deletes your Supabase Auth user, and wipes user-scoped local caches and App Lock credentials from your device. Only a non-reversible SHA-256 deletion digest and table row-count summary (containing zero PII) are recorded in `account_deletion_audit`.

## 7. Contact

For privacy questions or deletion assistance, contact the developer via the support email listed on the Google Play Store listing for `com.johndera.financetracker`.
