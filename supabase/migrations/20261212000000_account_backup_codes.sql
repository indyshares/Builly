-- One-time account recovery codes. Plaintext codes are never stored.
-- Only the Cloudflare Worker service role may execute the RPCs or access rows.

create table if not exists public.account_backup_code_batches (
  batch_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index if not exists account_backup_code_one_active_batch
  on public.account_backup_code_batches (user_id)
  where revoked_at is null;

create table if not exists public.account_backup_codes (
  code_id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.account_backup_code_batches(batch_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'unused'
    check (status in ('unused', 'reserved', 'used', 'revoked')),
  created_at timestamptz not null default now(),
  used_at timestamptz,
  reserved_until timestamptz,
  reservation_hash text
);

create index if not exists account_backup_codes_user_status
  on public.account_backup_codes (user_id, status);
create index if not exists account_backup_codes_reservation
  on public.account_backup_codes (reservation_hash)
  where reservation_hash is not null;

alter table public.account_backup_code_batches enable row level security;
alter table public.account_backup_codes enable row level security;
revoke all on public.account_backup_code_batches from anon, authenticated;
revoke all on public.account_backup_codes from anon, authenticated;
grant all on public.account_backup_code_batches to service_role;
grant all on public.account_backup_codes to service_role;

create or replace function public.rotate_account_backup_codes(
  p_user_id uuid,
  p_code_hashes text[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_id uuid;
  v_count integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or coalesce(array_length(p_code_hashes, 1), 0) <> 10 then
    raise exception 'exactly 10 backup codes are required' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_code_hashes) as h
    where h is null or h !~ '^[0-9a-f]{64}$'
  ) or (select count(distinct h) from unnest(p_code_hashes) as h) <> 10 then
    raise exception 'invalid backup code hashes' using errcode = '22023';
  end if;

  update public.account_backup_code_batches
    set revoked_at = now()
    where user_id = p_user_id and revoked_at is null;
  update public.account_backup_codes
    set status = 'revoked', reservation_hash = null, reserved_until = null
    where user_id = p_user_id and status in ('unused', 'reserved');

  insert into public.account_backup_code_batches (user_id)
    values (p_user_id) returning batch_id into v_batch_id;

  insert into public.account_backup_codes (batch_id, user_id, code_hash)
    select v_batch_id, p_user_id, h from unnest(p_code_hashes) as h;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.reserve_account_backup_code(
  p_code_hash text,
  p_reservation_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_code_hash !~ '^[0-9a-f]{64}$' or p_reservation_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  update public.account_backup_codes
    set status = 'unused', reservation_hash = null, reserved_until = null
    where status = 'reserved' and reserved_until <= now();

  update public.account_backup_codes
    set status = 'reserved',
        reservation_hash = p_reservation_hash,
        reserved_until = now() + interval '5 minutes'
    where code_hash = p_code_hash and status = 'unused'
    returning user_id into v_user_id;
  return v_user_id;
end;
$$;

create or replace function public.finish_account_backup_code_recovery(
  p_reservation_hash text,
  p_succeeded boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.account_backup_codes
    set status = case when p_succeeded then 'used' else 'unused' end,
        used_at = case when p_succeeded then now() else null end,
        reservation_hash = null,
        reserved_until = null
    where status = 'reserved' and reservation_hash = p_reservation_hash;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create or replace function public.count_account_backup_codes(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select count(*)::integer into v_count
    from public.account_backup_codes
    where user_id = p_user_id and status = 'unused';
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.rotate_account_backup_codes(uuid, text[]) from public, anon, authenticated;
revoke all on function public.reserve_account_backup_code(text, text) from public, anon, authenticated;
revoke all on function public.finish_account_backup_code_recovery(text, boolean) from public, anon, authenticated;
revoke all on function public.count_account_backup_codes(uuid) from public, anon, authenticated;
grant execute on function public.rotate_account_backup_codes(uuid, text[]) to service_role;
grant execute on function public.reserve_account_backup_code(text, text) to service_role;
grant execute on function public.finish_account_backup_code_recovery(text, boolean) to service_role;
grant execute on function public.count_account_backup_codes(uuid) to service_role;
