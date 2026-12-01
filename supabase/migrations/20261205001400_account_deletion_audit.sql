-- Finance Tracker Backend Stage 10 (Play readiness & account deletion)
-- Purpose: provide a service_role-only FK-safe account data purge function
-- and a zero-PII deletion audit ledger for Google Play / GDPR compliance.
-- Prerequisite: 20261202001100_atomic_goal_contributions.sql.
-- Compatibility: additive; safe for existing mobile clients.
-- Lock profile: short DDL lock for the new table and function creation; runtime
-- deletes are scoped to one user's records.
-- Verification queries:
--   select proname, prosecdef, proconfig from pg_proc where proname = 'purge_user_account_data';
--   select has_function_privilege('authenticated', 'public.purge_user_account_data(uuid)', 'execute'); -- false
--   select has_function_privilege('anon', 'public.purge_user_account_data(uuid)', 'execute'); -- false
-- Recovery: additive; revoke execute on purge_user_account_data or drop the
-- function/table if reverting before any Edge Function cutover.

begin;

create table if not exists public.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  deleted_user_hash text not null check (deleted_user_hash ~ '^[0-9a-f]{64}$'),
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object'),
  deleted_at timestamptz not null default timezone('utc', now())
);

alter table public.account_deletion_audit enable row level security;
revoke all on table public.account_deletion_audit from public, anon, authenticated;

comment on table public.account_deletion_audit is
  'Service role only. Non-reversible SHA-256 deletion digest and row counts with zero PII.';

create or replace function public.purge_user_account_data(
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owned_workspace_ids uuid[];
  v_count integer;
  v_summary jsonb := '{}'::jsonb;
begin
  if p_user_id is null then
    raise exception 'User id is required.'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(id), '{}'::uuid[])
  into v_owned_workspace_ids
  from public.workspaces
  where owner_user_id = p_user_id;

  delete from public.goal_contributions
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('goal_contributions', v_count);

  delete from public.goals
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('goals', v_count);

  delete from public.transaction_attachments
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('transaction_attachments', v_count);

  delete from public.draft_receipts
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('draft_receipts', v_count);

  if to_regclass('public.telegram_held_receipt_photos') is not null then
    execute 'delete from public.telegram_held_receipt_photos where owner_user_id = $1'
      using p_user_id;
  end if;

  delete from public.transaction_drafts
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('transaction_drafts', v_count);

  delete from public.transaction_mutations
  where user_id = p_user_id;
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('transaction_mutations', v_count);

  delete from public.transactions
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('transactions', v_count);

  delete from public.financial_accounts
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('financial_accounts', v_count);

  delete from public.ai_usage
  where owner_user_id = p_user_id;
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('ai_usage', v_count);

  if to_regclass('public.ai_assistant_usage') is not null then
    execute 'delete from public.ai_assistant_usage where owner_user_id = $1'
      using p_user_id;
  end if;

  delete from public.channel_link_codes
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('channel_link_codes', v_count);

  delete from public.channel_connections
  where owner_user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('channel_connections', v_count);

  delete from public.workspace_members
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('workspace_members', v_count);

  delete from public.workspaces
  where owner_user_id = p_user_id;
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('workspaces', v_count);

  delete from public.profiles
  where id = p_user_id;
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('profiles', v_count);

  insert into public.account_deletion_audit (deleted_user_hash, summary)
  values (
    encode(sha256(convert_to(p_user_id::text, 'UTF8')), 'hex'),
    v_summary
  );

  return v_summary;
end;
$$;

revoke all on function public.purge_user_account_data(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.purge_user_account_data(uuid)
  to service_role;

comment on function public.purge_user_account_data(uuid) is
  'Service role only. Purges all database rows owned by a user in FK-safe order after Storage removal.';

commit;
