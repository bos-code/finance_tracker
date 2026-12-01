-- Finance Tracker Backend Phase 5A — Bank Statement Import Foundation
-- Purpose: add 'statement_import' transaction source, statement import metadata,
-- parsed row staging, saved bank column templates, deterministic category rules,
-- reconciliation links, scoped SHA-256 deduplication, private storage bucket,
-- and owner/workspace-scoped RLS.
-- Prerequisite: 20261202001100_atomic_goal_contributions.sql.
-- Compatibility: strictly forward-only and additive; never drops or alters
-- existing ledger rows.

begin;

alter table public.transactions
  drop constraint if exists transactions_source_check,
  add constraint transactions_source_check
    check (
      source in (
        'mobile_app',
        'telegram',
        'whatsapp',
        'web_dashboard',
        'import',
        'statement_import',
        'system'
      )
    );

create or replace function public.handle_statement_import_transaction_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source = 'statement_import' then
    if not exists (
      select 1
      from public.workspace_members wm
      join public.financial_accounts fa
        on fa.workspace_id = wm.workspace_id
       and fa.id = new.account_id
      where wm.workspace_id = new.workspace_id
        and wm.user_id = new.user_id
        and not fa.is_archived
    ) then
      raise exception using
        errcode = '42501',
        message = 'Statement import transactions must target an active owned workspace account';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.source = 'statement_import' then
    if new.user_id <> old.user_id or new.workspace_id <> old.workspace_id then
      raise exception using
        errcode = '42501',
        message = 'Statement import transaction ownership is immutable';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists transactions_statement_import_guard on public.transactions;
create trigger transactions_statement_import_guard
before insert or update on public.transactions
for each row execute function public.handle_statement_import_transaction_guard();

revoke all on function public.handle_statement_import_transaction_guard()
  from public;

create table if not exists public.bank_statement_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid,
  bank_name text not null check (char_length(trim(bank_name)) between 1 and 80),
  template_name text not null check (char_length(trim(template_name)) between 1 and 80),
  file_format text not null check (file_format in ('csv', 'xlsx', 'pdf')),
  column_mapping jsonb not null default '{}'::jsonb
    check (jsonb_typeof(column_mapping) = 'object'),
  date_format text check (date_format is null or date_format in ('DMY', 'MDY', 'YMD')),
  delimiter text check (delimiter is null or char_length(delimiter) = 1),
  sheet_name text check (sheet_name is null or char_length(trim(sheet_name)) between 1 and 128),
  header_row_index integer check (header_row_index is null or header_row_index >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint bank_statement_templates_account_fk
    foreign key (workspace_id, account_id)
    references public.financial_accounts (workspace_id, id)
    on delete set null
);

create index if not exists bank_statement_templates_workspace_idx
  on public.bank_statement_templates (user_id, workspace_id, bank_name);

create table if not exists public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid not null,
  template_id uuid references public.bank_statement_templates (id) on delete set null,
  file_name text not null check (char_length(trim(file_name)) between 1 and 255),
  mime_type text not null
    check (
      mime_type in (
        'text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/pdf'
      )
    ),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 15728640),
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  storage_bucket text not null default 'statement-imports'
    check (storage_bucket = 'statement-imports'),
  storage_path text
    check (
      storage_path is null
      or (
        storage_path like
          user_id::text || '/' || workspace_id::text || '/' || id::text || '/%'
        and position('..' in storage_path) = 0
      )
    ),
  source_retained boolean not null default false,
  status text not null default 'parsed'
    check (
      status in (
        'uploaded',
        'parsing',
        'parsed',
        'ready_for_review',
        'committed',
        'partially_committed',
        'failed',
        'unsupported',
        'undone'
      )
    ),
  failure_reason text check (
    failure_reason is null or char_length(failure_reason) <= 500
  ),
  balance_check_status text not null default 'incomplete'
    check (balance_check_status in ('verified', 'incomplete', 'failed')),
  balance_check_details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(balance_check_details) = 'object'),
  statement_order text not null default 'unknown'
    check (statement_order in ('ascending', 'descending', 'unknown')),
  currency_code text not null references public.currencies (code)
    on update cascade on delete restrict,
  total_rows integer not null default 0 check (total_rows >= 0),
  matched_count integer not null default 0 check (matched_count >= 0),
  probable_count integer not null default 0 check (probable_count >= 0),
  new_count integer not null default 0 check (new_count >= 0),
  conflict_count integer not null default 0 check (conflict_count >= 0),
  committed_at timestamptz,
  undone_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint statement_imports_account_fk
    foreign key (workspace_id, account_id)
    references public.financial_accounts (workspace_id, id)
    on delete restrict,
  constraint statement_imports_user_account_hash_unique
    unique (user_id, account_id, file_hash),
  constraint statement_imports_scope_identity_unique
    unique (id, user_id, workspace_id, account_id)
);

create index if not exists statement_imports_workspace_created_idx
  on public.statement_imports (workspace_id, account_id, created_at desc);

create table if not exists public.statement_import_rows (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid not null,
  row_index integer not null check (row_index >= 0),
  transaction_date date not null,
  value_date date,
  type text not null check (type in ('Expenditure', 'Revenue')),
  amount numeric(12, 2) not null check (amount > 0 and amount <= 9999999999.99),
  amount_minor bigint not null check (amount_minor > 0),
  currency_code text not null references public.currencies (code)
    on update cascade on delete restrict,
  balance numeric(14, 2),
  balance_minor bigint,
  raw_description text not null check (char_length(raw_description) <= 2000),
  narration text not null check (char_length(narration) <= 500),
  normalized_merchant text not null check (char_length(normalized_merchant) <= 200),
  category_id text not null default 'uncategorized'
    check (char_length(trim(category_id)) between 1 and 64),
  category_source text not null default 'fallback'
    check (category_source in ('user_rule', 'learned', 'keyword', 'fallback')),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  occurrence_index integer not null default 1 check (occurrence_index >= 1),
  match_status text not null check (match_status in ('matched', 'probable_match', 'new', 'conflict')),
  matched_transaction_id uuid references public.transactions (id) on delete set null,
  match_confidence numeric(4, 3) not null default 0 check (match_confidence between 0 and 1),
  review_decision text not null default 'pending'
    check (review_decision in ('pending', 'approved', 'skipped')),
  committed_transaction_id uuid references public.transactions (id) on delete set null,
  balance_verified boolean not null default false,
  validation_flags jsonb not null default '[]'::jsonb
    check (jsonb_typeof(validation_flags) = 'array'),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint statement_import_rows_import_fk
    foreign key (import_id, user_id, workspace_id, account_id)
    references public.statement_imports (id, user_id, workspace_id, account_id)
    on delete cascade,
  constraint statement_import_rows_import_row_idx_unique
    unique (import_id, row_index)
);

create index if not exists statement_import_rows_import_idx
  on public.statement_import_rows (import_id, row_index);
create index if not exists statement_import_rows_fingerprint_idx
  on public.statement_import_rows (account_id, fingerprint);

create table if not exists public.category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  pattern text not null check (char_length(trim(pattern)) between 1 and 120),
  match_type text not null default 'contains'
    check (match_type in ('contains', 'starts_with', 'exact')),
  transaction_type text check (
    transaction_type is null or transaction_type in ('Expenditure', 'Revenue')
  ),
  category_id text not null check (char_length(trim(category_id)) between 1 and 64),
  priority integer not null default 100 check (priority between 0 and 10000),
  is_active boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists category_rules_workspace_priority_idx
  on public.category_rules (user_id, workspace_id, is_active, priority asc);

create table if not exists public.reconciliation_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  account_id uuid not null,
  import_id uuid not null,
  import_row_id uuid not null references public.statement_import_rows (id) on delete cascade,
  transaction_id uuid not null references public.transactions (id) on delete cascade,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  link_status text not null check (link_status in ('matched', 'imported', 'unlinked')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint reconciliation_links_import_fk
    foreign key (import_id, user_id, workspace_id, account_id)
    references public.statement_imports (id, user_id, workspace_id, account_id)
    on delete cascade,
  constraint reconciliation_links_row_unique unique (import_row_id)
);

create index if not exists reconciliation_links_account_fingerprint_idx
  on public.reconciliation_links (account_id, fingerprint)
  where link_status <> 'unlinked';

create index if not exists reconciliation_links_transaction_idx
  on public.reconciliation_links (transaction_id);

-- Updated_at triggers
drop trigger if exists bank_statement_templates_set_updated_at on public.bank_statement_templates;
create trigger bank_statement_templates_set_updated_at
before update on public.bank_statement_templates
for each row execute function public.handle_row_updated_at();

drop trigger if exists statement_imports_set_updated_at on public.statement_imports;
create trigger statement_imports_set_updated_at
before update on public.statement_imports
for each row execute function public.handle_row_updated_at();

drop trigger if exists statement_import_rows_set_updated_at on public.statement_import_rows;
create trigger statement_import_rows_set_updated_at
before update on public.statement_import_rows
for each row execute function public.handle_row_updated_at();

drop trigger if exists category_rules_set_updated_at on public.category_rules;
create trigger category_rules_set_updated_at
before update on public.category_rules
for each row execute function public.handle_row_updated_at();

drop trigger if exists reconciliation_links_set_updated_at on public.reconciliation_links;
create trigger reconciliation_links_set_updated_at
before update on public.reconciliation_links
for each row execute function public.handle_row_updated_at();

-- Row Level Security across all statement import tables
alter table public.bank_statement_templates enable row level security;
alter table public.statement_imports enable row level security;
alter table public.statement_import_rows enable row level security;
alter table public.category_rules enable row level security;
alter table public.reconciliation_links enable row level security;

create policy "Owners can view bank statement templates"
on public.bank_statement_templates for select to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can create bank statement templates"
on public.bank_statement_templates for insert to authenticated
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can update bank statement templates"
on public.bank_statement_templates for update to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id))
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can delete bank statement templates"
on public.bank_statement_templates for delete to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can view statement imports"
on public.statement_imports for select to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can create statement imports"
on public.statement_imports for insert to authenticated
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can update statement imports"
on public.statement_imports for update to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id))
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can delete statement imports"
on public.statement_imports for delete to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can view statement import rows"
on public.statement_import_rows for select to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can create statement import rows"
on public.statement_import_rows for insert to authenticated
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can update statement import rows"
on public.statement_import_rows for update to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id))
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can delete statement import rows"
on public.statement_import_rows for delete to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can view category rules"
on public.category_rules for select to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can create category rules"
on public.category_rules for insert to authenticated
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can update category rules"
on public.category_rules for update to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id))
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can delete category rules"
on public.category_rules for delete to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can view reconciliation links"
on public.reconciliation_links for select to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can create reconciliation links"
on public.reconciliation_links for insert to authenticated
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can update reconciliation links"
on public.reconciliation_links for update to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id))
with check (auth.uid() = user_id and public.is_workspace_member(workspace_id));

create policy "Owners can delete reconciliation links"
on public.reconciliation_links for delete to authenticated
using (auth.uid() = user_id and public.is_workspace_member(workspace_id));

grant select, insert, update, delete on public.bank_statement_templates to authenticated;
grant select, insert, update, delete on public.statement_imports to authenticated;
grant select, insert, update, delete on public.statement_import_rows to authenticated;
grant select, insert, update, delete on public.category_rules to authenticated;
grant select, insert, update, delete on public.reconciliation_links to authenticated;

-- Private storage bucket for ephemeral statement parsing (purged post-parse by default)
insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'statement-imports',
  'statement-imports',
  false,
  15728640,
  array[
    'text/csv',
    'text/plain',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/pdf'
  ]::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Owners can upload private statement imports"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'statement-imports'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Owners can view private statement imports"
on storage.objects for select to authenticated
using (
  bucket_id = 'statement-imports'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "Owners can remove private statement imports"
on storage.objects for delete to authenticated
using (
  bucket_id = 'statement-imports'
  and (storage.foldername(name))[1] = auth.uid()::text
);

commit;
