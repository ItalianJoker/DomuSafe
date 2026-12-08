-- Premium custom field definitions (phase 2 §6.24).
-- Class C: label and options in clear text; values live in each row's custom_fields jsonb.
-- Class A/B: label and options inside the definition envelope; values inside the record envelope.
-- At most 50 active definitions per (family, module). Archive hides a definition without deleting values.

create table public.custom_field_definitions (
  id               uuid primary key check (uuid_extract_version(id) = 7),
  version          integer not null default 1 check (version >= 1),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references public.auth_users(id) on delete set null,
  updated_by       uuid references public.auth_users(id) on delete set null,
  family_id        uuid not null references public.families(id) on delete cascade,
  module           text not null check (module ~ '^[a-z_]{2,40}$'),
  section          text check (section is null or section ~ '^[a-z_]{2,40}$'),
  field_key        text not null check (field_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  field_type       text not null check (field_type in (
                     'text', 'long_text', 'number', 'money', 'date', 'boolean',
                     'select', 'multi_select', 'url', 'phone', 'email'
                   )),
  data_class       public.data_class not null,
  label            text check (label is null or char_length(btrim(label)) between 1 and 80),
  options          jsonb check (
                     options is null
                     or (
                       jsonb_typeof(options) = 'array'
                       and octet_length(options::text) <= 8192
                     )
                   ),
  required         boolean not null default false,
  sort_order       smallint not null default 0,
  archived_at      timestamptz,
  enc_scope_id     uuid,
  enc_key_version  integer,
  enc_dek          bytea,
  enc_payload      bytea,
  unique (family_id, id),
  unique nulls not distinct (family_id, module, section, field_key),
  check ((data_class = 'C') = (label is not null)),
  check ((data_class = 'C') = (enc_payload is null)),
  check (num_nulls(enc_scope_id, enc_key_version, enc_dek, enc_payload) in (0, 4)),
  check (enc_dek is null or octet_length(enc_dek) between 29 and 256),
  check (enc_payload is null or octet_length(enc_payload) between 29 and 262144),
  check (
    field_type not in ('select', 'multi_select')
    or (
      options is not null
      and jsonb_typeof(options) = 'array'
      and jsonb_array_length(options) between 1 and 50
    )
  ),
  check (
    field_type in ('select', 'multi_select')
    or options is null
  ),
  foreign key (family_id, enc_scope_id) references public.key_scopes(family_id, id),
  foreign key (enc_scope_id, enc_key_version) references public.scope_key_versions(scope_id, version)
);

create index custom_field_definitions_family_module_idx
  on public.custom_field_definitions (family_id, module, sort_order, created_at)
  where archived_at is null;

create trigger custom_field_definitions_touch before update on public.custom_field_definitions
  for each row execute function app.touch_updated_at();

alter table public.custom_field_definitions enable row level security;

create policy tenant on public.custom_field_definitions for all to domusafe_app
  using (family_id = app.family_id() and (select app.is_member()))
  with check (family_id = app.family_id() and (select app.is_member()));

-- Administrators and parents manage definitions (permission custom_fields.manage).
create policy managers on public.custom_field_definitions as restrictive for all to domusafe_app
  using ((select app.principal()) = 'system' or (select app.role()) = any ('{admin,parent}'::public.member_role[]))
  with check ((select app.principal()) = 'system' or (select app.role()) = any ('{admin,parent}'::public.member_role[]));

grant select, insert, update, delete on public.custom_field_definitions to domusafe_app;
