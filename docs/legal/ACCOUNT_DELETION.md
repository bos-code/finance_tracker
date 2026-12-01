# Finance Tracker Account & Data Deletion

**Application package:** `com.johndera.financetracker`  
**Google Play Account Deletion URL target:** Host this page (or a web page mirroring these steps) and set `EXPO_PUBLIC_ACCOUNT_DELETION_URL` in EAS `production` builds.

## Option 1: Delete Directly Inside the App (Immediate)

1. Open **Finance Tracker** and sign in to the account you want to delete.
2. Go to the **Profile** tab.
3. Scroll to **Session** and tap **Delete account** (also accessible from **Data controls → Delete account**).
4. Review the summary of data that will be permanently erased.
5. Enter your **current password**, type `DELETE`, and tap **Permanently delete account**.

## Option 2: Request Account Deletion From the Web

If you no longer have the mobile app installed on your device:

1. **Reinstall or open Finance Tracker** on Android (or the web build) and sign in with your email and password (or reset your password via **Forgot password?** if needed) to use the immediate self-service **Delete account** flow above; **or**
2. **Submit a verified deletion request** to the developer support email listed on the Google Play Store page for `com.johndera.financetracker` from the **exact email address** registered to your Finance Tracker account with the subject line:  
   `Account Deletion Request — Finance Tracker`
3. After ownership verification, the administrator runs the `delete-account` / `purge_user_account_data` purge for your verified user ID and confirms completion.

## What Data Is Deleted

Confirmed account deletion permanently removes:

- **Supabase Auth account:** Your login email, credentials, and active sessions (`auth.admin.deleteUser`).
- **Private receipt files:** All objects stored under your user ID in the private `transaction-receipts` Storage bucket (removed first; if Storage removal fails partway, deletion aborts cleanly so you can retry without orphaned files).
- **Database records (`public.purge_user_account_data`):**
  - `goal_contributions` and `goals`
  - `transaction_attachments` and `draft_receipts`
  - `transaction_drafts`, `transaction_mutations`, and `transactions`
  - `financial_accounts`
  - `ai_usage`
  - `channel_link_codes` and `channel_connections` (revokes any linked Telegram bot identity)
  - `workspace_members`, `workspaces`, and `profiles`
- **Device-local data (when deleted in-app):** User-scoped offline transaction caches, pending sync queues, workspace caches, staged receipt files, App Lock PIN / attempt counters in `SecureStore`, and in-memory React Query caches.

## What Is Retained

- **Zero personal data (PII)** is retained after deletion completes.
- A non-reversible SHA-256 digest of the deleted UUID and deleted row counts (`public.account_deletion_audit`, accessible to `service_role` only) is stored solely as a technical deletion audit record and cannot be used to identify or contact you.
- Stale unattached receipts abandoned before deletion are also purged automatically after 7 days by `receipt-orphan-cleanup`.
