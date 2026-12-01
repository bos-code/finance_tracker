# Delete Account Edge Function

Permanently deletes the authenticated user's Finance Tracker account and owned data:

1. Verifies the caller's Bearer JWT via `supabaseAdmin.auth.getUser(token)`.
2. Rejects any request body specifying `user_id` / `userId` / `owner_user_id`.
3. Requires `{ confirmation: "DELETE", password: "..." }` and re-verifies the user's current password.
4. Removes all private receipt objects under `${userId}/` in the `transaction-receipts` Storage bucket.
5. Invokes `public.purge_user_account_data(user_id)` (`service_role` only) to remove all owned DB rows in FK-safe order and write a zero-PII SHA-256 deletion audit digest.
6. Calls `supabaseAdmin.auth.admin.deleteUser(user.id)`.

Required Edge Function environment variables (built-in in Supabase):

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`

Deploy with JWT verification enabled (`supabase functions deploy delete-account`).
