-- Additive control-plane foundation for Builly 2.0.
-- Existing D1/Drive/Sheets records are not modified or removed by this migration.
-- Tenant writes are Worker-mediated; authenticated clients receive only scoped reads.

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 120),
    left(coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', ''), 2048)
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_profile();
revoke all on function public.handle_new_auth_profile() from public, anon, authenticated;

create table if not exists public.organizations (
  organization_id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 48),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_user_id, slug),
  unique (organization_id, owner_user_id)
);

create table if not exists public.organization_members (
  member_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'editor', 'viewer')),
  status text not null default 'active' check (status in ('active', 'invited', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create table if not exists public.organization_invitations (
  invitation_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  invited_email text not null,
  role text not null check (role in ('admin', 'editor', 'viewer')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create table if not exists public.projects (
  project_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 48),
  description text not null default '' check (length(description) <= 2000),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug),
  unique (organization_id, project_id)
);

create table if not exists public.data_connections (
  connection_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  provider text not null check (provider in ('byo_supabase', 'builly_cloud', 'legacy_drive_sheets')),
  status text not null default 'pending' check (status in ('pending', 'active', 'error', 'disconnected')),
  project_url text,
  publishable_key text,
  last_checked_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, project_id) on delete cascade,
  unique (project_id, connection_id),
  check (project_url is null or (project_url ~ '^https://[a-z0-9-]+[.]supabase[.]co$'))
);

create unique index if not exists data_connections_one_active_per_project
  on public.data_connections(project_id) where status = 'active';

-- The secret payload is encrypted by the Worker before insertion. The table is
-- intentionally not readable/writable by anon/authenticated, even with a valid JWT.
create table if not exists public.data_connection_credentials (
  credential_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  encrypted_secret bytea not null,
  encryption_iv bytea not null,
  key_version text not null default 'v1',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, project_id) on delete cascade,
  foreign key (project_id, connection_id)
    references public.data_connections(project_id, connection_id) on delete cascade,
  unique (connection_id)
);

create table if not exists public.subscriptions (
  subscription_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  provider text not null default 'gumroad' check (provider = 'gumroad'),
  product_id text not null,
  recurrence text check (recurrence in ('monthly', 'yearly')),
  status text not null check (status in ('inactive', 'pending_verification', 'active', 'past_due', 'cancellation_pending', 'expired', 'refunded', 'disputed', 'suspended')),
  paid_through_at timestamptz,
  last_verified_at timestamptz,
  next_verification_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.licenses (
  license_id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(subscription_id) on delete cascade,
  license_fingerprint text not null unique,
  encrypted_license_key bytea not null,
  encryption_iv bytea not null,
  gumroad_sale_id text,
  gumroad_subscription_id text,
  recurrence text check (recurrence in ('monthly', 'yearly')),
  refunded boolean not null default false,
  chargebacked boolean not null default false,
  disputed boolean not null default false,
  cancellation_requested_at timestamptz,
  subscription_ended_at timestamptz,
  subscription_failed_at timestamptz,
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.license_verification_logs (
  verification_id uuid primary key default gen_random_uuid(),
  license_id uuid references public.licenses(license_id) on delete set null,
  organization_id uuid references public.organizations(organization_id) on delete set null,
  provider text not null default 'gumroad' check (provider = 'gumroad'),
  outcome text not null check (outcome in ('valid', 'invalid', 'refunded', 'disputed', 'chargebacked', 'transient_error')),
  safe_reason_code text,
  verified_at timestamptz not null default now()
);
create index if not exists license_verification_logs_org_time_idx
  on public.license_verification_logs(organization_id, verified_at desc);

create table if not exists public.product_entitlements (
  entitlement_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  product_code text not null,
  status text not null check (status in ('inactive', 'pending_verification', 'active', 'past_due', 'cancellation_pending', 'expired', 'refunded', 'disputed', 'suspended')),
  source_subscription_id uuid references public.subscriptions(subscription_id) on delete set null,
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (organization_id, product_code),
  check (ends_at is null or starts_at is null or ends_at >= starts_at)
);

create table if not exists public.usage_counters (
  usage_counter_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  project_id uuid,
  metric_code text not null,
  period_start timestamptz not null,
  quantity numeric(20, 4) not null default 0 check (quantity >= 0),
  measured_at timestamptz not null default now(),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, project_id) on delete cascade
);
create unique index if not exists usage_counters_scope_period_unique
  on public.usage_counters(organization_id, project_id, metric_code, period_start) nulls not distinct;

create table if not exists public.cloud_provisioning_jobs (
  job_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  project_id uuid,
  status text not null check (status in ('queued', 'provisioning', 'validating', 'ready', 'failed', 'cancelled')),
  idempotency_key text not null unique,
  progress jsonb not null default '{}'::jsonb,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, project_id) on delete cascade
);

create table if not exists public.audit_logs (
  audit_id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(organization_id) on delete set null,
  project_id uuid,
  actor_user_id uuid references auth.users(id) on delete set null,
  event_code text not null,
  target_type text,
  target_id text,
  safe_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, project_id) on delete set null
);

-- Explicit legacy mapping allows existing non-UUID IDs to be migrated without
-- pretending that old IDs are UUIDs or rewriting references in the source systems.
create table if not exists public.legacy_id_mappings (
  mapping_id uuid primary key default gen_random_uuid(),
  legacy_system text not null,
  resource_type text not null,
  legacy_id text not null,
  target_id uuid not null,
  created_at timestamptz not null default now(),
  unique (legacy_system, resource_type, legacy_id),
  unique (legacy_system, resource_type, target_id)
);

create index if not exists organization_members_user_status_idx
  on public.organization_members(user_id, status);
create index if not exists organization_members_org_role_idx
  on public.organization_members(organization_id, role, status);
create index if not exists projects_org_status_created_idx
  on public.projects(organization_id, status, created_at desc);
create index if not exists data_connections_org_project_status_idx
  on public.data_connections(organization_id, project_id, status);
create index if not exists subscriptions_org_status_idx
  on public.subscriptions(organization_id, status);
create index if not exists entitlements_org_status_idx
  on public.product_entitlements(organization_id, status);
create index if not exists usage_org_metric_period_idx
  on public.usage_counters(organization_id, metric_code, period_start desc);
create index if not exists provisioning_jobs_status_created_idx
  on public.cloud_provisioning_jobs(status, created_at);
create index if not exists audit_logs_org_created_idx
  on public.audit_logs(organization_id, created_at desc);

create or replace function public.is_organization_member(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

create or replace function public.has_organization_role(
  p_organization_id uuid,
  p_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.organization_members m
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = any(p_roles)
  );
$$;

revoke all on function public.is_organization_member(uuid) from public, anon;
revoke all on function public.has_organization_role(uuid, text[]) from public, anon;
grant execute on function public.is_organization_member(uuid) to authenticated, service_role;
grant execute on function public.has_organization_role(uuid, text[]) to authenticated, service_role;

alter table public.profiles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_invitations enable row level security;
alter table public.projects enable row level security;
alter table public.data_connections enable row level security;
alter table public.data_connection_credentials enable row level security;
alter table public.subscriptions enable row level security;
alter table public.licenses enable row level security;
alter table public.license_verification_logs enable row level security;
alter table public.product_entitlements enable row level security;
alter table public.usage_counters enable row level security;
alter table public.cloud_provisioning_jobs enable row level security;
alter table public.audit_logs enable row level security;
alter table public.legacy_id_mappings enable row level security;

-- Remove broad default grants before granting intentional access.
revoke all on public.profiles, public.organizations, public.organization_members,
  public.organization_invitations, public.projects, public.data_connections,
  public.data_connection_credentials, public.subscriptions, public.licenses,
  public.license_verification_logs,
  public.product_entitlements, public.usage_counters, public.cloud_provisioning_jobs,
  public.audit_logs, public.legacy_id_mappings from anon, authenticated;
grant all on public.profiles, public.organizations, public.organization_members,
  public.organization_invitations, public.projects, public.data_connections,
  public.data_connection_credentials, public.subscriptions, public.licenses,
  public.license_verification_logs,
  public.product_entitlements, public.usage_counters, public.cloud_provisioning_jobs,
  public.audit_logs, public.legacy_id_mappings to service_role;
grant select on public.profiles, public.organizations, public.organization_members,
  public.organization_invitations, public.projects, public.data_connections,
  public.subscriptions, public.product_entitlements, public.usage_counters,
  public.cloud_provisioning_jobs, public.audit_logs to authenticated;
grant update (display_name, avatar_url, updated_at) on public.profiles to authenticated;

create policy profiles_select_self on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));
create policy profiles_update_self on public.profiles
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy organizations_select_member on public.organizations
  for select to authenticated using (public.is_organization_member(organization_id));
create policy organization_members_select_self_or_admin on public.organization_members
  for select to authenticated using (
    user_id = (select auth.uid())
    or public.has_organization_role(organization_id, array['owner', 'admin']::text[])
  );
create policy invitations_select_admin on public.organization_invitations
  for select to authenticated using (
    public.has_organization_role(organization_id, array['owner', 'admin']::text[])
  );
create policy projects_select_member on public.projects
  for select to authenticated using (public.is_organization_member(organization_id));
create policy data_connections_select_member on public.data_connections
  for select to authenticated using (public.is_organization_member(organization_id));
create policy subscriptions_select_admin on public.subscriptions
  for select to authenticated using (
    public.has_organization_role(organization_id, array['owner', 'admin']::text[])
  );
create policy entitlements_select_member on public.product_entitlements
  for select to authenticated using (public.is_organization_member(organization_id));
create policy usage_select_member on public.usage_counters
  for select to authenticated using (public.is_organization_member(organization_id));
create policy provisioning_select_admin on public.cloud_provisioning_jobs
  for select to authenticated using (
    public.has_organization_role(organization_id, array['owner', 'admin']::text[])
  );
create policy audit_logs_select_admin on public.audit_logs
  for select to authenticated using (
    organization_id is not null
    and public.has_organization_role(organization_id, array['owner', 'admin']::text[])
  );

-- No policies/grants for user-facing roles on credentials, license keys or legacy mappings.
