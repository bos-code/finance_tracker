-- Atomic in-app transaction draft confirmation (Q01/F24).
-- Generalizes the single-transaction pattern used by telegram_confirm_draft so
-- mobile/web confirmation never creates an orphan transaction on partial failure.

create or replace function public.confirm_transaction_draft(
  p_draft_id uuid,
  p_account_id uuid,
  p_type text,
  p_amount numeric,
  p_note text,
  p_category_id text,
  p_transaction_date date,
  p_currency_code text,
  p_base_currency_code text,
  p_exchange_rate numeric default 1,
  p_workspace_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_now timestamp with time zone;
  v_draft public.transaction_drafts%rowtype;
  v_tx public.transactions%rowtype;
  v_idempotency_key text;
  v_amount numeric;
  v_exchange_rate numeric;
  v_currency_code text;
  v_base_currency_code text;
  v_note text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required.'
      using errcode = '42501';
  end if;

  select *
  into v_draft
  from public.transaction_drafts d
  where d.id = p_draft_id
  for update;

  if not found then
    raise exception 'Transaction draft not found.'
      using errcode = 'P0002';
  end if;

  if v_draft.owner_user_id <> v_user_id then
    raise exception 'Not allowed to confirm this transaction draft.'
      using errcode = '42501';
  end if;

  if p_workspace_id is not null and v_draft.workspace_id <> p_workspace_id then
    raise exception 'Draft does not belong to this workspace.'
      using errcode = '42501';
  end if;

  if not public.is_workspace_member(v_draft.workspace_id) then
    raise exception 'Not a member of this workspace.'
      using errcode = '42501';
  end if;

  v_now := timezone('utc', now());
  v_amount := round(p_amount, 2);
  v_exchange_rate := coalesce(round(p_exchange_rate, 8), 1);
  v_currency_code := upper(trim(coalesce(p_currency_code, '')));
  v_base_currency_code := upper(trim(coalesce(p_base_currency_code, '')));
  v_note := left(coalesce(nullif(trim(p_note), ''), v_draft.original_text), 500);
  v_idempotency_key := 'transaction:draft:' || p_draft_id::text;

  if v_draft.lifecycle = 'confirmed' then
    select *
    into v_tx
    from public.transactions t
    where t.id = v_draft.confirmed_transaction_id
      and t.deleted_at is null;

    if found
      and v_tx.workspace_id = v_draft.workspace_id
      and v_tx.account_id = p_account_id
      and v_tx.type = p_type
      and round(v_tx.amount, 2) = v_amount
      and coalesce(v_tx.note, '') = coalesce(v_note, '')
      and v_tx.category_id = p_category_id
      and v_tx.transaction_date = p_transaction_date
      and upper(v_tx.currency_code) = v_currency_code
      and upper(v_tx.base_currency_code) = v_base_currency_code
      and round(v_tx.exchange_rate, 8) = v_exchange_rate
    then
      return jsonb_build_object(
        'draft', to_jsonb(v_draft),
        'transaction', to_jsonb(v_tx)
      );
    end if;

    raise exception 'This draft was already confirmed with different transaction details.'
      using errcode = '23505';
  end if;

  if v_draft.lifecycle <> 'pending_confirmation' then
    raise exception 'Review the draft and mark it ready before confirming.'
      using errcode = '22023';
  end if;

  if coalesce(array_length(v_draft.missing_fields, 1), 0) > 0 then
    raise exception 'Resolve every missing field before confirming.'
      using errcode = '22023';
  end if;

  if v_draft.expires_at <= v_now then
    raise exception 'This transaction draft has expired.'
      using errcode = '22023';
  end if;

  select *
  into v_tx
  from public.mutate_transaction(
    'create',
    v_idempotency_key,
    null,
    null,
    p_type,
    v_amount,
    v_note,
    p_category_id,
    p_transaction_date,
    v_draft.source,
    v_draft.workspace_id,
    p_account_id,
    v_currency_code,
    v_base_currency_code,
    v_exchange_rate
  )
  limit 1;

  if v_tx.id is null then
    raise exception 'Draft confirmation did not produce a saved transaction.'
      using errcode = '22023';
  end if;

  update public.transaction_drafts
  set confirmed_transaction_id = v_tx.id,
      lifecycle = 'confirmed',
      updated_at = v_now
  where id = v_draft.id
  returning *
  into v_draft;

  return jsonb_build_object(
    'draft', to_jsonb(v_draft),
    'transaction', to_jsonb(v_tx)
  );
end;
$$;

revoke all on function public.confirm_transaction_draft(
  uuid,
  uuid,
  text,
  numeric,
  text,
  text,
  date,
  text,
  text,
  numeric,
  uuid
) from public, anon, authenticated, service_role;

grant execute on function public.confirm_transaction_draft(
  uuid,
  uuid,
  text,
  numeric,
  text,
  text,
  date,
  text,
  text,
  numeric,
  uuid
) to authenticated;
