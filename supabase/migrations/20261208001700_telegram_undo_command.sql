-- Finance Tracker Backend Stage 9 (scoped /undo command for Telegram)
-- Purpose: allow an active linked Telegram chat to undo its own last active
-- Telegram-sourced transaction atomically, without ever touching entries from
-- other users, workspaces, or non-Telegram sources (mobile_app, web, etc.).
-- Prerequisite: 20261022000600_telegram_channel_connections.sql and
-- 20260803000300_workspace_currency_foundation.sql.
-- Trust model: service_role only. The webhook authenticates Telegram's secret
-- header; this function re-checks the active Telegram connection, locks the
-- target transaction row FOR UPDATE, verifies ownership, workspace, active
-- confirmed state, and source = 'telegram', then delegates the soft delete to
-- public.mutate_transaction('delete', ...) under a transaction-local owner
-- claim so audit logs, revisions, and deletion timestamps stay identical to
-- in-app deletes.

begin;

create or replace function public.telegram_undo_last_transaction(
  p_provider_user_id text,
  p_transaction_id uuid default null
)
returns table (outcome text, result_transaction_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_workspace uuid;
  v_tx public.transactions%rowtype;
  v_key text;
  v_deleted public.transactions%rowtype;
begin
  select c.owner_user_id, c.workspace_id
  into v_owner, v_workspace
  from public.channel_connections c
  where c.provider = 'telegram'
    and c.provider_user_id = p_provider_user_id
    and c.status = 'active';
  if not found then
    return query select 'not_linked'::text, null::uuid;
    return;
  end if;

  if p_transaction_id is not null then
    -- Lock the exact previewed row owned by this connection's user/workspace.
    select * into v_tx
    from public.transactions t
    where t.id = p_transaction_id
      and t.user_id = v_owner
      and t.workspace_id = v_workspace
    for update;

    if not found then
      return query select 'not_found'::text, null::uuid;
      return;
    end if;

    if v_tx.source <> 'telegram' then
      return query select 'not_eligible'::text, null::uuid;
      return;
    end if;

    if v_tx.lifecycle = 'deleted' or v_tx.deleted_at is not null then
      return query select 'already_undone'::text, v_tx.id;
      return;
    end if;

    if v_tx.lifecycle <> 'confirmed' then
      return query select 'not_eligible'::text, null::uuid;
      return;
    end if;
  else
    -- Lock the most recent active Telegram-sourced transaction for this user/workspace.
    select * into v_tx
    from public.transactions t
    where t.user_id = v_owner
      and t.workspace_id = v_workspace
      and t.source = 'telegram'
      and t.lifecycle = 'confirmed'
      and t.deleted_at is null
    order by t.created_at desc, t.id desc
    limit 1
    for update;

    if not found then
      return query select 'not_found'::text, null::uuid;
      return;
    end if;
  end if;

  v_key := 'telegram:undo:' || v_tx.id::text;

  -- mutate_transaction authorises on auth.uid(), so act as the transaction
  -- owner for this single transaction (the setting is transaction-local).
  perform set_config('request.jwt.claim.sub', v_owner::text, true);

  select * into v_deleted
  from public.mutate_transaction(
    'delete',
    v_key,
    v_tx.id,
    v_tx.revision
  );

  perform set_config('request.jwt.claim.sub', '', true);

  return query select 'undone'::text, v_deleted.id;
end;
$$;

revoke all on function public.telegram_undo_last_transaction(text, uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.telegram_undo_last_transaction(text, uuid)
  to service_role;

comment on function public.telegram_undo_last_transaction(text, uuid) is
  'Service role only. Soft-deletes an active Telegram-sourced transaction owned by the active Telegram connection via mutate_transaction.';

commit;
