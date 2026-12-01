-- Finance Tracker Core Workflows: Accounts, Persistent Workspace Categories & Soft-Delete Restore
-- Purpose:
--   1. Ensure opening_balance exists on public.financial_accounts and expose
--      authenticated security definer RPCs to create, update, and archive accounts.
--   2. Add public.workspace_categories with RLS and authenticated security definer
--      upsert_workspace_category RPC, guaranteeing 'uncategorized' as fallback.
--   3. Add authenticated security definer restore_transaction RPC for undo-delete.
-- Prerequisite: 20261202001100_atomic_goal_contributions.sql.

begin;

alter table public.financial_accounts
  add column if not exists opening_balance numeric(12, 2) not null default 0;

create table if not exists public.workspace_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  category_id text not null check (
    char_length(trim(category_id)) between 1 and 64
    and category_id ~ '^[a-z0-9_]+$'
  ),
  type text not null check (type in ('Expenditure', 'Revenue')),
  label text not null check (char_length(trim(label)) between 1 and 64),
  icon_name text not null default 'tag-outline'
    check (char_length(trim(icon_name)) between 1 and 64),
  signal_color text not null default '#64748b'
    check (signal_color ~ '^#[0-9A-Fa-f]{6}$'),
  is_archived boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (workspace_id, category_id)
);

create index if not exists workspace_categories_workspace_type_idx
  on public.workspace_categories (workspace_id, type, is_archived, label);

drop trigger if exists workspace_categories_set_updated_at on public.workspace_categories;
create trigger workspace_categories_set_updated_at
before update on public.workspace_categories
for each row execute function public.handle_row_updated_at();

alter table public.workspace_categories enable row level security;

revoke all on table public.workspace_categories from anon, authenticated;
grant select on table public.workspace_categories to authenticated;

drop policy if exists "Workspace members can view categories" on public.workspace_categories;
create policy "Workspace members can view categories"
on public.workspace_categories for select to authenticated
using (public.is_workspace_member(workspace_id));

-- Seed 'uncategorized' fallback for existing workspaces.
insert into public.workspace_categories (
  workspace_id,
  category_id,
  type,
  label,
  icon_name,
  signal_color,
  is_archived
)
select
  w.id,
  'uncategorized',
  'Expenditure',
  'Uncategorized',
  'tag-outline',
  '#64748b',
  false
from public.workspaces w
on conflict (workspace_id, category_id) do nothing;

create or replace function public.create_financial_account(
  p_workspace_id uuid,
  p_name text,
  p_account_type text default 'custom',
  p_currency_code text default null,
  p_opening_balance numeric default 0,
  p_set_default boolean default false
)
returns setof public.financial_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_workspace public.workspaces%rowtype;
  v_name text := trim(coalesce(p_name, ''));
  v_account_type text := lower(trim(coalesce(p_account_type, 'custom')));
  v_currency text;
  v_opening_balance numeric(14, 2) := round(coalesce(p_opening_balance, 0), 2);
  v_set_default boolean := coalesce(p_set_default, false);
  v_created public.financial_accounts%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_workspace_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can create accounts.' using errcode = '42501';
  end if;

  select * into v_workspace
  from public.workspaces
  where id = p_workspace_id
  for update;

  if not found then
    raise exception 'Workspace not found.' using errcode = 'P0002';
  end if;

  if char_length(v_name) not between 1 and 80 then
    raise exception 'Account name must be between 1 and 80 characters.' using errcode = '22023';
  end if;

  if v_account_type not in ('cash', 'bank', 'savings', 'mobile_money', 'card', 'custom') then
    raise exception 'Unsupported account type.' using errcode = '22023';
  end if;

  v_currency := upper(coalesce(nullif(trim(p_currency_code), ''), v_workspace.default_currency));
  if not exists (select 1 from public.currencies where code = v_currency) then
    raise exception 'Unsupported currency code.' using errcode = '22023';
  end if;

  if v_opening_balance is null or abs(v_opening_balance) > 9999999999.99 then
    raise exception 'Invalid opening balance.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.financial_accounts
    where workspace_id = p_workspace_id and is_default and not is_archived
  ) then
    v_set_default := true;
  end if;

  if v_set_default then
    update public.financial_accounts
    set is_default = false
    where workspace_id = p_workspace_id and is_default and not is_archived;
  end if;

  insert into public.financial_accounts (
    workspace_id,
    owner_user_id,
    name,
    account_type,
    currency_code,
    opening_balance,
    is_default,
    is_archived
  ) values (
    p_workspace_id,
    v_user_id,
    v_name,
    v_account_type,
    v_currency,
    v_opening_balance,
    v_set_default,
    false
  )
  returning * into v_created;

  return next v_created;
  return;
end;
$$;

revoke all on function public.create_financial_account(uuid, text, text, text, numeric, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.create_financial_account(uuid, text, text, text, numeric, boolean)
  to authenticated;

create or replace function public.update_financial_account(
  p_account_id uuid,
  p_name text default null,
  p_account_type text default null,
  p_opening_balance numeric default null,
  p_set_default boolean default null
)
returns setof public.financial_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_account public.financial_accounts%rowtype;
  v_name text;
  v_account_type text;
  v_opening_balance numeric(14, 2);
  v_updated public.financial_accounts%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_account
  from public.financial_accounts
  where id = p_account_id
  for update;

  if not found then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;

  if not public.is_workspace_owner(v_account.workspace_id) then
    raise exception 'Only the workspace owner can update accounts.' using errcode = '42501';
  end if;

  if v_account.is_archived then
    raise exception 'Archived accounts cannot be modified.' using errcode = '22023';
  end if;

  v_name := case
    when p_name is null then v_account.name
    else trim(p_name)
  end;
  if char_length(v_name) not between 1 and 80 then
    raise exception 'Account name must be between 1 and 80 characters.' using errcode = '22023';
  end if;

  v_account_type := case
    when p_account_type is null then v_account.account_type
    else lower(trim(p_account_type))
  end;
  if v_account_type not in ('cash', 'bank', 'savings', 'mobile_money', 'card', 'custom') then
    raise exception 'Unsupported account type.' using errcode = '22023';
  end if;

  v_opening_balance := case
    when p_opening_balance is null then v_account.opening_balance
    else round(p_opening_balance, 2)
  end;
  if v_opening_balance is null or abs(v_opening_balance) > 9999999999.99 then
    raise exception 'Invalid opening balance.' using errcode = '22023';
  end if;

  if coalesce(p_set_default, false) and not v_account.is_default then
    update public.financial_accounts
    set is_default = false
    where workspace_id = v_account.workspace_id
      and id <> v_account.id
      and is_default
      and not is_archived;
  end if;

  update public.financial_accounts
  set
    name = v_name,
    account_type = v_account_type,
    opening_balance = v_opening_balance,
    is_default = case
      when coalesce(p_set_default, false) then true
      else is_default
    end
  where id = v_account.id
  returning * into v_updated;

  return next v_updated;
  return;
end;
$$;

revoke all on function public.update_financial_account(uuid, text, text, numeric, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.update_financial_account(uuid, text, text, numeric, boolean)
  to authenticated;

create or replace function public.archive_financial_account(
  p_account_id uuid
)
returns setof public.financial_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_account public.financial_accounts%rowtype;
  v_active_count integer;
  v_replacement_id uuid;
  v_archived public.financial_accounts%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_account
  from public.financial_accounts
  where id = p_account_id
  for update;

  if not found then
    raise exception 'Account not found.' using errcode = 'P0002';
  end if;

  if not public.is_workspace_owner(v_account.workspace_id) then
    raise exception 'Only the workspace owner can archive accounts.' using errcode = '42501';
  end if;

  if v_account.is_archived then
    return next v_account;
    return;
  end if;

  select count(*) into v_active_count
  from public.financial_accounts
  where workspace_id = v_account.workspace_id
    and not is_archived;

  if v_active_count <= 1 then
    raise exception 'Cannot archive the only active account in this workspace.' using errcode = '22023';
  end if;

  if v_account.is_default then
    select id into v_replacement_id
    from public.financial_accounts
    where workspace_id = v_account.workspace_id
      and id <> v_account.id
      and not is_archived
    order by created_at asc
    limit 1
    for update;
  end if;

  update public.financial_accounts
  set is_archived = true,
      is_default = false
  where id = v_account.id
  returning * into v_archived;

  if v_replacement_id is not null then
    update public.financial_accounts
    set is_default = true
    where id = v_replacement_id;
  end if;

  return next v_archived;
  return;
end;
$$;

revoke all on function public.archive_financial_account(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.archive_financial_account(uuid)
  to authenticated;

create or replace function public.upsert_workspace_category(
  p_workspace_id uuid,
  p_category_id text,
  p_type text,
  p_label text,
  p_icon_name text default 'tag-outline',
  p_signal_color text default '#64748b',
  p_is_archived boolean default false
)
returns setof public.workspace_categories
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_category_id text := lower(trim(coalesce(p_category_id, '')));
  v_type text := trim(coalesce(p_type, ''));
  v_label text := trim(coalesce(p_label, ''));
  v_icon_name text := trim(coalesce(nullif(p_icon_name, ''), 'tag-outline'));
  v_signal_color text := trim(coalesce(nullif(p_signal_color, ''), '#64748b'));
  v_is_archived boolean := coalesce(p_is_archived, false);
  v_saved public.workspace_categories%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if not public.is_workspace_member(p_workspace_id) then
    raise exception 'Workspace access denied.' using errcode = '42501';
  end if;

  if v_category_id = '' or char_length(v_category_id) > 64 or v_category_id !~ '^[a-z0-9_]+$' then
    raise exception 'Category id must use 1-64 lowercase alphanumeric or underscore characters.' using errcode = '22023';
  end if;

  if v_type not in ('Expenditure', 'Revenue') then
    raise exception 'Category type must be Expenditure or Revenue.' using errcode = '22023';
  end if;

  if char_length(v_label) not between 1 and 64 then
    raise exception 'Category label must be between 1 and 64 characters.' using errcode = '22023';
  end if;

  if char_length(v_icon_name) not between 1 and 64 then
    raise exception 'Invalid category icon.' using errcode = '22023';
  end if;

  if v_signal_color !~ '^#[0-9A-Fa-f]{6}$' then
    raise exception 'Invalid category signal colour.' using errcode = '22023';
  end if;

  if v_category_id = 'uncategorized' and v_is_archived then
    raise exception 'The uncategorized fallback category cannot be archived.' using errcode = '22023';
  end if;

  insert into public.workspace_categories (
    workspace_id,
    category_id,
    type,
    label,
    icon_name,
    signal_color,
    is_archived
  ) values (
    p_workspace_id,
    v_category_id,
    v_type,
    v_label,
    v_icon_name,
    v_signal_color,
    v_is_archived
  )
  on conflict (workspace_id, category_id) do update set
    type = excluded.type,
    label = excluded.label,
    icon_name = excluded.icon_name,
    signal_color = excluded.signal_color,
    is_archived = excluded.is_archived,
    updated_at = timezone('utc', now())
  returning * into v_saved;

  return next v_saved;
  return;
end;
$$;

revoke all on function public.upsert_workspace_category(uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.upsert_workspace_category(uuid, text, text, text, text, text, boolean)
  to authenticated;

create or replace function public.restore_transaction(
  p_transaction_id uuid,
  p_idempotency_key text
)
returns setof public.transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_claim_id uuid;
  v_existing public.transaction_mutations%rowtype;
  v_request_payload jsonb;
  v_result public.transactions%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_transaction_id is null then
    raise exception 'Missing transaction id.' using errcode = '23502';
  end if;

  if p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 128 then
    raise exception 'Invalid idempotency key.' using errcode = '22023';
  end if;

  v_request_payload := jsonb_build_object(
    'operation', 'restore',
    'transaction_id', p_transaction_id
  );

  insert into public.transaction_mutations (
    user_id, idempotency_key, operation, request_payload
  ) values (
    v_user_id, p_idempotency_key, 'update', v_request_payload
  )
  on conflict (user_id, idempotency_key) do nothing
  returning id into v_claim_id;

  if v_claim_id is null then
    select * into v_existing
    from public.transaction_mutations
    where user_id = v_user_id and idempotency_key = p_idempotency_key;

    if v_existing.request_payload <> v_request_payload then
      raise exception 'Idempotency key was reused with another request.' using errcode = '23505';
    end if;

    if v_existing.result_snapshot is null then
      raise exception 'Mutation in progress.' using errcode = '40001';
    end if;

    v_result := jsonb_populate_record(
      null::public.transactions,
      v_existing.result_snapshot
    );
    return next v_result;
    return;
  end if;

  update public.transactions
  set lifecycle = 'confirmed'
  where id = p_transaction_id
    and user_id = v_user_id
    and public.is_workspace_member(workspace_id)
  returning * into v_result;

  if not found then
    raise exception 'Transaction not found.' using errcode = 'P0002';
  end if;

  update public.transaction_mutations
  set transaction_id = v_result.id, result_snapshot = to_jsonb(v_result)
  where id = v_claim_id;

  return next v_result;
  return;
end;
$$;

revoke all on function public.restore_transaction(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.restore_transaction(uuid, text)
  to authenticated;

commit;
