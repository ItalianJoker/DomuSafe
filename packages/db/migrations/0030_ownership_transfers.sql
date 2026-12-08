-- Ownership transfers (phase 2 §6.2, phase 3 §6.3).
-- Class C. One pending transfer per family; expires after seven days.
-- Stripe billing subscriptions are not in the schema yet; accept updates families.owner_account_id only.

create type public.ownership_transfer_status as enum (
  'pending',
  'accepted',
  'cancelled',
  'expired'
);

create table public.ownership_transfers (
  id               uuid primary key default uuidv7(),
  family_id        uuid not null references public.families(id) on delete cascade,
  from_account_id  uuid not null references public.auth_users(id) on delete restrict,
  to_account_id    uuid not null references public.auth_users(id) on delete restrict,
  status           public.ownership_transfer_status not null default 'pending',
  expires_at       timestamptz not null,
  decided_at       timestamptz,
  version          integer not null default 1 check (version >= 1),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references public.auth_users(id) on delete set null,
  unique (family_id, id),
  check (from_account_id <> to_account_id),
  check ((status = 'pending') = (decided_at is null))
);
create unique index ownership_transfers_pending_family_idx
  on public.ownership_transfers (family_id)
  where status = 'pending';
create index ownership_transfers_to_account_idx
  on public.ownership_transfers (to_account_id, status);
create trigger ownership_transfers_touch before update on public.ownership_transfers
  for each row execute function app.touch_updated_at();

alter table public.ownership_transfers enable row level security;
create policy tenant on public.ownership_transfers for all to domusafe_app
  using (family_id = app.family_id() and (select app.is_member()))
  with check (family_id = app.family_id() and (select app.is_member()));
create policy admins_write on public.ownership_transfers as restrictive for all to domusafe_app
  using (
    (select app.principal()) = 'system'
    or (select app.role()) = 'admin'
    or from_account_id = app.account_id()
    or to_account_id = app.account_id()
  )
  with check (
    (select app.principal()) = 'system'
    or (select app.role()) = 'admin'
    or from_account_id = app.account_id()
    or to_account_id = app.account_id()
  );

grant select, insert, update, delete on public.ownership_transfers to domusafe_app;
