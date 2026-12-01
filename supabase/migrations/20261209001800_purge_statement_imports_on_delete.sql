-- Finance Tracker Backend Stage 11 (PXXL Backend Migration & Phase 5 Account Deletion Fix)
-- Purpose: update public.purge_user_account_data(uuid) to purge Phase 3/5
-- statement import and custom category tables in FK-safe order BEFORE deleting
-- public.financial_accounts (which statement_imports references ON DELETE RESTRICT)
-- and public.workspaces, while preserving all existing cleanup and audit logging.
-- Prerequisite: 20261205001400_account_deletion_audit.sql,
--               20261206001500_statement_imports.sql,
--               20261207001600_statement_import_commit_undo.sql.
-- Compatibility: strictly forward-only; never modifies previously deployed migrations.

begin;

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

  -- Phase 5 statement import & categorization tables (must run before transactions,
  -- financial_accounts [ON DELETE RESTRICT on statement_imports], and workspaces).
  delete from public.statement_import_commits
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('statement_import_commits', v_count);

  delete from public.reconciliation_links
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('reconciliation_links', v_count);

  delete from public.statement_import_rows
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('statement_import_rows', v_count);

  delete from public.statement_imports
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('statement_imports', v_count);

  delete from public.bank_statement_templates
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('bank_statement_templates', v_count);

  delete from public.category_rules
  where user_id = p_user_id
     or workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('category_rules', v_count);

  delete from public.workspace_categories
  where workspace_id = any(v_owned_workspace_ids);
  get diagnostics v_count = row_count;
  v_summary := v_summary || jsonb_build_object('workspace_categories', v_count);

  -- Existing Phase 1-4 account cleanup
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
  'Service role only. Purges all database rows owned by a user in FK-safe order (including Phase 3/5 statement imports and categories) after Storage removal.';

commit;
