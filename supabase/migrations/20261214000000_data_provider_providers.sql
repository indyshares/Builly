-- Align the control-plane metadata schema with the four replacement providers.
-- The Worker's D1 registry remains authoritative for active connections and
-- document storage; these tables describe the same tenant boundaries centrally.

alter table public.data_connections
  drop constraint if exists data_connections_provider_check;
alter table public.data_connections
  add constraint data_connections_provider_check
  check (provider in (
    'builly_cloud', 'byo_supabase', 'byo_cloudflare', 'byo_connector', 'legacy_drive_sheets'
  ));

alter table public.data_connections
  drop constraint if exists data_connections_project_url_check;
alter table public.data_connections
  add constraint data_connections_project_url_check
  check (project_url is null or project_url ~ '^https://');

alter table public.data_connections
  add column if not exists label text not null default 'Database connection';
alter table public.data_connections
  add column if not exists connector_database text
    check (connector_database in ('sqlite', 'postgres'));

comment on table public.data_connections is
  'Central metadata mirror. The Cloudflare Worker D1 registry is authoritative for active provider routing.';
