begin;

create extension if not exists pgtap with schema extensions;
select extensions.plan(6);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_user_meta_data, created_at, updated_at
) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'rls-owner@example.test', '', now(), '{}'::jsonb, now(), now()),
  ('22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated',
   'rls-other@example.test', '', now(), '{}'::jsonb, now(), now())
on conflict (id) do nothing;

insert into public.organizations (organization_id, owner_user_id, name, slug)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        '11111111-1111-4111-8111-111111111111', 'RLS Test Org', 'rls-test-org');
insert into public.organization_members (organization_id, user_id, role)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        '11111111-1111-4111-8111-111111111111', 'owner');
insert into public.projects (
  project_id, organization_id, created_by, name, slug
) values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  '11111111-1111-4111-8111-111111111111',
  'RLS Test Project', 'rls-test-project'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

select extensions.is(
  (select count(*)::integer from public.organizations where organization_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  1,
  'a member can read their organization'
);
select extensions.is(
  (select count(*)::integer from public.projects where project_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  1,
  'a member can read a project in their organization'
);

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
select extensions.is(
  (select count(*)::integer from public.organizations where organization_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  0,
  'another user cannot read the organization'
);
select extensions.is(
  (select count(*)::integer from public.projects where project_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  0,
  'another user cannot read the project'
);
select extensions.throws_ok(
  $$insert into public.organization_members (organization_id, user_id, role)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'owner')$$,
  '42501',
  null,
  'a user cannot grant themselves organization membership'
);
select extensions.throws_ok(
  $$update public.projects set name = 'stolen' where project_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,
  '42501',
  null,
  'a non-member cannot update another organization project'
);

reset role;
select * from extensions.finish();
rollback;
