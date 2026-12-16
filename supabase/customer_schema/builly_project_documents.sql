-- Install in a customer Supabase project only when using the BYO Supabase provider.
-- This creates one namespaced table; it does not modify or overwrite existing data.

create table if not exists public.builly_project_documents (
  project_id text not null,
  collection text not null check (collection in (
    'site', 'pages', 'cms', 'inbox', 'assets', 'releases', 'runtime'
  )),
  resource_id text not null,
  revision bigint not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  primary key (project_id, collection, resource_id)
);

create index if not exists builly_project_documents_project_collection_idx
  on public.builly_project_documents (project_id, collection);

alter table public.builly_project_documents enable row level security;

-- No policies are granted to anon/authenticated. Builly's Worker accesses this
-- table with the encrypted secret key, which is never returned to the browser.
revoke all on public.builly_project_documents from anon, authenticated;
grant all on public.builly_project_documents to service_role;
