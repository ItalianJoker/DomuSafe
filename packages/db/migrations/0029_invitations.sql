-- Family invitations (phase 2 §6.2 / §8.10, phase 3 §6.1).
-- Link or QR join: single-use token (SHA-256 stored), optional key package (DS-ENV), max 14 days.
-- Public open and accept run through security-definer functions before a family session exists.

create type public.invitation_delivery as enum ('link', 'qr', 'email');

create table public.invitations (
  id                     uuid primary key check (uuid_extract_version(id) = 7),
  version                integer not null default 1 check (version >= 1),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  created_by             uuid references public.auth_users(id) on delete set null,
  updated_by             uuid references public.auth_users(id) on delete set null,
  family_id              uuid not null references public.families(id) on delete cascade,
  role                   public.member_role not null,
  all_houses             boolean not null default true,
  all_residents          boolean not null default true,
  house_ids              uuid[] not null default '{}'::uuid[],
  resident_ids           uuid[] not null default '{}'::uuid[],
  membership_expires_at  timestamptz,
  token_hash             bytea not null,
  key_package            bytea,
  key_package_scopes     jsonb not null default '[]'::jsonb
                         check (jsonb_typeof(key_package_scopes) = 'array'
                                and octet_length(key_package_scopes::text) <= 16384),
  delivery               public.invitation_delivery not null default 'link',
  email                  citext,
  expires_at             timestamptz not null,
  used_at                timestamptz,
  used_by                uuid references public.auth_users(id) on delete set null,
  revoked_at             timestamptz,
  unique (family_id, id),
  unique (token_hash),
  check (octet_length(token_hash) = 32),
  check (key_package is null or (octet_length(key_package) >= 29 and get_byte(key_package, 0) = 1)),
  check (role <> 'guest' or membership_expires_at is not null),
  check (role <> 'guest' or (not all_houses and not all_residents)),
  check (role <> 'caregiver' or (not all_houses and not all_residents)),
  check ((all_houses and house_ids = '{}'::uuid[]) or (not all_houses and cardinality(house_ids) > 0)),
  -- When all_residents is true the list stays empty; guests may have an empty resident list.
  check (all_residents = false or resident_ids = '{}'::uuid[]),
  check ((revoked_at is null and used_at is null) = (key_package is not null)),
  check (num_nulls(used_at, used_by) in (0, 2)),
  check (email is null or delivery = 'email'),
  check (delivery <> 'email' or email is not null)
);
create index invitations_family_idx on public.invitations (family_id, created_at desc);
create trigger invitations_touch before update on public.invitations
  for each row execute function app.touch_updated_at();

-- Opens an invitation by SHA-256 of the raw token (no family session).
create function app.invitation_by_token(p_token_hash bytea)
  returns table (
    id uuid,
    family_id uuid,
    family_name text,
    role public.member_role,
    all_houses boolean,
    all_residents boolean,
    house_ids uuid[],
    resident_ids uuid[],
    membership_expires_at timestamptz,
    expires_at timestamptz,
    key_package bytea,
    key_package_scopes jsonb,
    used_at timestamptz,
    revoked_at timestamptz
  )
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
    select
      i.id,
      i.family_id,
      f.name,
      i.role,
      i.all_houses,
      i.all_residents,
      i.house_ids,
      i.resident_ids,
      i.membership_expires_at,
      i.expires_at,
      i.key_package,
      i.key_package_scopes,
      i.used_at,
      i.revoked_at
    from public.invitations i
    join public.families f on f.id = i.family_id
    where i.token_hash = p_token_hash
      and f.deleted_at is null
  $$;

-- Accepts a pending invitation for the calling account: creates membership and scopes, marks used.
create function app.accept_invitation(p_token_hash bytea)
  returns table (
    membership_id uuid,
    family_id uuid,
    role public.member_role
  )
  language plpgsql
  volatile
  security definer
  set search_path = public, pg_temp
  as $$
declare
  caller uuid := app.account_id();
  inv public.invitations%rowtype;
  new_membership_id uuid;
  house_id uuid;
  resident_id uuid;
begin
  if app.principal() <> 'account' or caller is null then
    raise exception 'Only an account can accept an invitation' using errcode = '42501';
  end if;

  select * into inv
  from public.invitations i
  where i.token_hash = p_token_hash
  for update;

  if not found then
    return;
  end if;

  if inv.revoked_at is not null or inv.used_at is not null or inv.expires_at <= now() then
    return;
  end if;

  if exists (
    select 1
    from public.memberships m
    where m.family_id = inv.family_id and m.account_id = caller and m.status = 'active'
  ) then
    raise exception 'Already a member of this family'
      using errcode = '23505', constraint = 'memberships_family_id_account_id_key';
  end if;

  insert into public.memberships (
    family_id, account_id, role, all_houses, all_residents, expires_at, created_by
  ) values (
    inv.family_id,
    caller,
    inv.role,
    inv.all_houses,
    inv.all_residents,
    inv.membership_expires_at,
    inv.created_by
  )
  returning id into new_membership_id;

  if not inv.all_houses then
    foreach house_id in array inv.house_ids loop
      insert into public.membership_houses (membership_id, family_id, house_id)
        values (new_membership_id, inv.family_id, house_id);
    end loop;
  end if;

  if not inv.all_residents then
    foreach resident_id in array inv.resident_ids loop
      insert into public.membership_residents (membership_id, family_id, resident_id)
        values (new_membership_id, inv.family_id, resident_id);
    end loop;
  end if;

  update public.invitations
    set used_at = now(),
        used_by = caller,
        key_package = null,
        updated_by = caller,
        version = version + 1
    where id = inv.id;

  update public.account_profiles
    set primary_family_id = coalesce(primary_family_id, inv.family_id),
        last_family_id = inv.family_id
    where account_id = caller;

  return query select new_membership_id, inv.family_id, inv.role;
end
$$;

alter table public.invitations enable row level security;
create policy tenant on public.invitations for all to domusafe_app
  using (family_id = app.family_id() and (select app.is_member()))
  with check (family_id = app.family_id() and (select app.is_member()));
-- Administrators and parents manage invitations (parents may only create guests — module policy).
create policy managers on public.invitations as restrictive for all to domusafe_app
  using ((select app.principal()) = 'system' or (select app.role()) = any ('{admin,parent}'::public.member_role[]))
  with check ((select app.principal()) = 'system' or (select app.role()) = any ('{admin,parent}'::public.member_role[]));

grant select, insert, update, delete on public.invitations to domusafe_app;
grant execute on function app.invitation_by_token(bytea) to domusafe_app;
grant execute on function app.accept_invitation(bytea) to domusafe_app;
