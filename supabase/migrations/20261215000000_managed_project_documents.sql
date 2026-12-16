-- Managed project documents for the builly_cloud provider.
-- All owner-scoped data lives in Supabase. The Worker accesses rows only with
-- the service role / secret key; browser clients have no write path.

create table if not exists public.cloud_data_documents (
  project_id uuid not null references public.projects(project_id) on delete cascade,
  collection text not null check (collection in (
    'site', 'pages', 'cms', 'inbox', 'assets', 'releases', 'runtime'
  )),
  resource_id text not null check (length(trim(resource_id)) between 1 and 160),
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  primary key (project_id, collection, resource_id)
);

create index if not exists cloud_data_documents_project_collection_idx
  on public.cloud_data_documents (project_id, collection, updated_at desc);

alter table public.cloud_data_documents enable row level security;

revoke all on public.cloud_data_documents from anon, authenticated;
grant all on public.cloud_data_documents to service_role;

-- Authenticated members may read managed documents directly, but every write
-- must go through the Worker so revision checks and audit rules stay enforced.
create policy cloud_documents_select_member on public.cloud_data_documents
  for select to authenticated using (
    exists (
      select 1 from public.projects p
      where p.project_id = cloud_data_documents.project_id
        and public.is_organization_member(p.organization_id)
    )
  );

comment on table public.cloud_data_documents is
  'Owner-scoped managed project documents. Writes are Worker-mediated with optimistic revisions.';
