-- Atomic idempotent goal contributions (Item 28).
-- Serializes concurrent contributions per goal row with FOR UPDATE and deduplicates
-- retries via a per-user idempotency key ledger.

create table if not exists public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.goals (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 1 and 128),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 9999999999.99),
  created_at timestamp with time zone not null default timezone('utc', now()),
  unique (user_id, idempotency_key)
);

create index if not exists goal_contributions_goal_created_idx
  on public.goal_contributions (goal_id, created_at desc);

alter table public.goal_contributions enable row level security;
revoke all on table public.goal_contributions from public, anon, authenticated;
grant select on table public.goal_contributions to authenticated;

drop policy if exists "Users can view own goal contributions"
  on public.goal_contributions;
create policy "Users can view own goal contributions"
  on public.goal_contributions for select to authenticated
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id));

create or replace function public.contribute_to_goal(
  p_goal_id uuid,
  p_amount numeric,
  p_idempotency_key text,
  p_workspace_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_goal public.goals%rowtype;
  v_existing public.goal_contributions%rowtype;
  v_amount numeric(12, 2);
  v_key text := trim(coalesce(p_idempotency_key, ''));
begin
  if v_user_id is null then
    raise exception 'Authentication required.'
      using errcode = '42501';
  end if;

  if v_key = '' or char_length(v_key) > 128 then
    raise exception 'Idempotency key required.'
      using errcode = '22023';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 9999999999.99 then
    raise exception 'Invalid contribution amount.'
      using errcode = '22023';
  end if;

  v_amount := round(p_amount, 2);
  if v_amount is null or v_amount <= 0 or v_amount > 9999999999.99 then
    raise exception 'Invalid contribution amount.'
      using errcode = '22023';
  end if;

  select *
  into v_goal
  from public.goals g
  where g.id = p_goal_id
  for update;

  if not found then
    raise exception 'Goal not found.'
      using errcode = 'P0002';
  end if;

  if v_goal.user_id <> v_user_id
     or (p_workspace_id is not null and v_goal.workspace_id <> p_workspace_id)
     or not public.is_workspace_member(v_goal.workspace_id) then
    raise exception 'Not allowed to contribute to this goal.'
      using errcode = '42501';
  end if;

  select *
  into v_existing
  from public.goal_contributions c
  where c.user_id = v_user_id
    and c.idempotency_key = v_key;

  if found then
    if v_existing.goal_id <> p_goal_id or v_existing.amount <> v_amount then
      raise exception 'Contribution idempotency key reused with different payload.'
        using errcode = '23505';
    end if;

    return jsonb_build_object(
      'goal', to_jsonb(v_goal),
      'contribution', to_jsonb(v_existing)
    );
  end if;

  insert into public.goal_contributions (
    goal_id,
    workspace_id,
    user_id,
    idempotency_key,
    amount
  )
  values (
    v_goal.id,
    v_goal.workspace_id,
    v_user_id,
    v_key,
    v_amount
  )
  returning *
  into v_existing;

  update public.goals
  set saved_amount = least(9999999999.99, saved_amount + v_amount),
      status = case
        when saved_amount + v_amount >= target_amount then 'completed'
        else status
      end,
      completed_at = case
        when saved_amount + v_amount >= target_amount and completed_at is null
          then timezone('utc', now())
        else completed_at
      end,
      updated_at = timezone('utc', now())
  where id = v_goal.id
  returning *
  into v_goal;

  return jsonb_build_object(
    'goal', to_jsonb(v_goal),
    'contribution', to_jsonb(v_existing)
  );
end;
$$;

revoke all on function public.contribute_to_goal(
  uuid,
  numeric,
  text,
  uuid
) from public, anon, authenticated, service_role;

grant execute on function public.contribute_to_goal(
  uuid,
  numeric,
  text,
  uuid
) to authenticated;
