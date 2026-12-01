-- Finance Tracker Backend Phase 5B — Atomic Statement Import Commit & Undo
-- Purpose: execute reviewed statement import commits and whole-import undos
-- atomically inside security-definer Postgres RPCs using mutate_transaction,
-- idempotency tracking, row locking, and owner/workspace checks.
-- Prerequisite: 20261206001500_statement_imports.sql.

begin;

create table if not exists public.statement_import_commits (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.statement_imports (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  idempotency_key text not null
    check (char_length(trim(idempotency_key)) between 8 and 128),
  payload_digest text not null,
  created_count integer not null default 0 check (created_count >= 0),
  linked_count integer not null default 0 check (linked_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  result_snapshot jsonb not null default '{}'::jsonb
    check (jsonb_typeof(result_snapshot) = 'object'),
  created_at timestamptz not null default timezone('utc', now()),
  unique (user_id, idempotency_key)
);

alter table public.statement_import_commits enable row level security;
revoke all on table public.statement_import_commits from anon, authenticated;
grant select on table public.statement_import_commits to authenticated;

create policy "Owners can view statement import commits"
  on public.statement_import_commits for select to authenticated
  using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create or replace function public.commit_statement_import(
  p_import_id uuid,
  p_workspace_id uuid,
  p_idempotency_key text,
  p_exchange_rate numeric default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', now());
  v_key text := trim(coalesce(p_idempotency_key, ''));
  v_import public.statement_imports%rowtype;
  v_workspace public.workspaces%rowtype;
  v_existing_commit public.statement_import_commits%rowtype;
  v_payload_digest text;
  v_exchange_rate numeric;
  v_row public.statement_import_rows%rowtype;
  v_tx public.transactions%rowtype;
  v_created_ids uuid[] := '{}'::uuid[];
  v_created_count integer := 0;
  v_linked_count integer := 0;
  v_skipped_count integer := 0;
  v_actionable_count integer := 0;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if char_length(v_key) < 8 or char_length(v_key) > 128 then
    raise exception 'Invalid statement commit idempotency key.' using errcode = '22023';
  end if;

  select *
  into v_import
  from public.statement_imports si
  where si.id = p_import_id
  for update;

  if not found then
    raise exception 'Statement import not found.' using errcode = 'P0002';
  end if;

  if v_import.user_id <> v_user_id
     or (p_workspace_id is not null and v_import.workspace_id <> p_workspace_id)
     or not public.is_workspace_member(v_import.workspace_id) then
    raise exception 'Not allowed to commit this statement import.' using errcode = '42501';
  end if;

  select *
  into v_workspace
  from public.workspaces w
  where w.id = v_import.workspace_id;

  if not found then
    raise exception 'Workspace not found.' using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.financial_accounts fa
    where fa.id = v_import.account_id
      and fa.workspace_id = v_import.workspace_id
      and not fa.is_archived
  ) then
    raise exception 'Statement target account is archived or missing.' using errcode = '22023';
  end if;

  if upper(v_import.currency_code) = upper(v_workspace.default_currency) then
    v_exchange_rate := 1;
  else
    v_exchange_rate := round(p_exchange_rate, 8);
    if v_exchange_rate is null or v_exchange_rate <= 0 then
      raise exception 'A positive exchange rate is required for non-base currency statements.'
        using errcode = '22023';
    end if;
  end if;

  -- Lock all import rows deterministically before computing payload digest
  perform 1
  from public.statement_import_rows r
  where r.import_id = v_import.id
  order by r.row_index asc
  for update;

  select md5(
    coalesce(
      string_agg(
        concat_ws(
          ':',
          r.id::text,
          r.row_index::text,
          r.match_status,
          r.review_decision,
          coalesce(r.matched_transaction_id::text, ''),
          r.category_id,
          r.narration,
          r.amount_minor::text,
          r.transaction_date::text,
          r.type
        ),
        '|'
        order by r.row_index asc
      ),
      ''
    )
  )
  into v_payload_digest
  from public.statement_import_rows r
  where r.import_id = v_import.id;

  select *
  into v_existing_commit
  from public.statement_import_commits sc
  where sc.user_id = v_user_id
    and sc.idempotency_key = v_key;

  if found then
    if v_existing_commit.import_id <> v_import.id
       or v_existing_commit.workspace_id <> v_import.workspace_id
       or v_existing_commit.payload_digest <> v_payload_digest then
      raise exception 'Statement import idempotency key reused with different payload.'
        using errcode = '23505';
    end if;
    return v_existing_commit.result_snapshot || jsonb_build_object('replayed', true);
  end if;

  if v_import.status = 'committed' then
    raise exception 'This statement import has already been committed.'
      using errcode = '23505';
  end if;

  if v_import.status not in ('parsed', 'ready_for_review') then
    raise exception 'This statement import is not in a reviewable state.'
      using errcode = '22023';
  end if;

  select count(*)
  into v_actionable_count
  from public.statement_import_rows r
  where r.import_id = v_import.id
    and r.review_decision <> 'skipped';

  if v_actionable_count > 500 then
    raise exception 'Statement import exceeds the 500-row commit batch limit.'
      using errcode = '22023';
  end if;

  if v_actionable_count = 0 then
    raise exception 'Select at least one row to import or link before committing.'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.statement_import_rows r
    where r.import_id = v_import.id
      and r.review_decision = 'pending'
      and r.match_status in ('probable_match', 'conflict', 'new')
  ) then
    raise exception 'Review or skip all pending rows before committing.'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.statement_import_rows r
    where r.import_id = v_import.id
      and r.review_decision <> 'skipped'
      and (
        r.validation_flags ?| array[
          'balance_failed',
          'error',
          'invalid_date',
          'ambiguous_date',
          'invalid_amount',
          'missing_or_zero_amount',
          'dual_debit_credit'
        ]
        or (v_import.balance_check_status = 'failed' and not r.balance_verified)
      )
  ) then
    raise exception 'Resolve or skip flagged and balance-failed rows before committing.'
      using errcode = '22023';
  end if;

  for v_row in
    select *
    from public.statement_import_rows r
    where r.import_id = v_import.id
    order by r.row_index asc
  loop
    if v_row.review_decision = 'skipped' then
      v_skipped_count := v_skipped_count + 1;
      continue;
    end if;

    if v_row.match_status = 'new' and v_row.review_decision = 'approved' then
      select *
      into v_tx
      from public.mutate_transaction(
        'create',
        'stmt_commit:' || v_row.id::text,
        null,
        null,
        v_row.type,
        v_row.amount,
        v_row.narration,
        v_row.category_id,
        v_row.transaction_date,
        'statement_import',
        v_import.workspace_id,
        v_import.account_id,
        v_row.currency_code,
        v_workspace.default_currency,
        v_exchange_rate
      )
      limit 1;

      if v_tx.id is null then
        raise exception 'Statement import row commit failed to create transaction.'
          using errcode = '22023';
      end if;

      update public.statement_import_rows
      set committed_transaction_id = v_tx.id,
          updated_at = v_now
      where id = v_row.id;

      insert into public.reconciliation_links (
        user_id,
        workspace_id,
        account_id,
        import_id,
        import_row_id,
        transaction_id,
        fingerprint,
        link_status
      )
      values (
        v_user_id,
        v_import.workspace_id,
        v_import.account_id,
        v_import.id,
        v_row.id,
        v_tx.id,
        v_row.fingerprint,
        'imported'
      )
      on conflict (import_row_id) do update
      set transaction_id = excluded.transaction_id,
          fingerprint = excluded.fingerprint,
          link_status = 'imported',
          updated_at = v_now;

      v_created_ids := array_append(v_created_ids, v_tx.id);
      v_created_count := v_created_count + 1;
    elsif v_row.matched_transaction_id is not null
          and (
            v_row.match_status = 'matched'
            or v_row.review_decision = 'approved'
          ) then
      if not exists (
        select 1
        from public.transactions t
        where t.id = v_row.matched_transaction_id
          and t.workspace_id = v_import.workspace_id
          and t.account_id = v_import.account_id
          and t.deleted_at is null
          and t.lifecycle <> 'deleted'
      ) then
        raise exception 'Matched ledger transaction no longer exists.'
          using errcode = 'P0002';
      end if;

      insert into public.reconciliation_links (
        user_id,
        workspace_id,
        account_id,
        import_id,
        import_row_id,
        transaction_id,
        fingerprint,
        link_status
      )
      values (
        v_user_id,
        v_import.workspace_id,
        v_import.account_id,
        v_import.id,
        v_row.id,
        v_row.matched_transaction_id,
        v_row.fingerprint,
        'matched'
      )
      on conflict (import_row_id) do update
      set transaction_id = excluded.transaction_id,
          fingerprint = excluded.fingerprint,
          link_status = 'matched',
          updated_at = v_now;

      v_linked_count := v_linked_count + 1;
    else
      raise exception 'Statement row % is missing a valid commit decision.', v_row.row_index
        using errcode = '22023';
    end if;
  end loop;

  update public.statement_imports
  set status = 'committed',
      committed_at = v_now,
      updated_at = v_now
  where id = v_import.id
  returning *
  into v_import;

  v_result := jsonb_build_object(
    'import', to_jsonb(v_import),
    'created_count', v_created_count,
    'linked_count', v_linked_count,
    'skipped_count', v_skipped_count,
    'created_transaction_ids', to_jsonb(v_created_ids),
    'replayed', false
  );

  insert into public.statement_import_commits (
    import_id,
    workspace_id,
    user_id,
    idempotency_key,
    payload_digest,
    created_count,
    linked_count,
    skipped_count,
    result_snapshot
  )
  values (
    v_import.id,
    v_import.workspace_id,
    v_user_id,
    v_key,
    v_payload_digest,
    v_created_count,
    v_linked_count,
    v_skipped_count,
    v_result
  );

  return v_result;
end;
$$;

create or replace function public.undo_statement_import(
  p_import_id uuid,
  p_workspace_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', now());
  v_import public.statement_imports%rowtype;
  v_target record;
  v_deleted_count integer := 0;
  v_preserved_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select *
  into v_import
  from public.statement_imports si
  where si.id = p_import_id
  for update;

  if not found then
    raise exception 'Statement import not found.' using errcode = 'P0002';
  end if;

  if v_import.user_id <> v_user_id
     or (p_workspace_id is not null and v_import.workspace_id <> p_workspace_id)
     or not public.is_workspace_member(v_import.workspace_id) then
    raise exception 'Not allowed to undo this statement import.' using errcode = '42501';
  end if;

  if v_import.status = 'undone' then
    return jsonb_build_object(
      'import', to_jsonb(v_import),
      'deleted_count', 0,
      'preserved_linked_count', 0
    );
  end if;

  if v_import.status not in ('committed', 'partially_committed') then
    raise exception 'Only committed statement imports can be undone.'
      using errcode = '22023';
  end if;

  -- Soft-delete ONLY transactions created by this statement import.
  -- Pre-existing manual transactions linked via reconciliation_links are preserved.
  for v_target in
    select
      r.id as row_id,
      t.id as transaction_id,
      t.revision as transaction_revision
    from public.statement_import_rows r
    join public.transactions t
      on t.id = r.committed_transaction_id
    where r.import_id = v_import.id
      and r.committed_transaction_id is not null
      and t.source = 'statement_import'
      and t.user_id = v_user_id
      and t.workspace_id = v_import.workspace_id
      and t.deleted_at is null
      and t.lifecycle <> 'deleted'
    for update of t
  loop
    perform public.mutate_transaction(
      'delete',
      'stmt_undo:' || v_target.row_id::text,
      v_target.transaction_id,
      v_target.transaction_revision
    );
    v_deleted_count := v_deleted_count + 1;
  end loop;

  select count(*)
  into v_preserved_count
  from public.reconciliation_links rl
  where rl.import_id = v_import.id
    and rl.link_status = 'matched';

  delete from public.reconciliation_links
  where import_id = v_import.id;

  update public.statement_imports
  set status = 'undone',
      undone_at = v_now,
      updated_at = v_now
  where id = v_import.id
  returning *
  into v_import;

  return jsonb_build_object(
    'import', to_jsonb(v_import),
    'deleted_count', v_deleted_count,
    'preserved_linked_count', v_preserved_count
  );
end;
$$;

revoke all on function public.commit_statement_import(uuid, uuid, text, numeric)
  from public, anon, authenticated, service_role;
grant execute on function public.commit_statement_import(uuid, uuid, text, numeric)
  to authenticated;

revoke all on function public.undo_statement_import(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.undo_statement_import(uuid, uuid)
  to authenticated;

commit;
