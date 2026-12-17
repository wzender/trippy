-- LOCAL DEVELOPMENT AND PLAIN POSTGRES ONLY (PGlite, Neon, any non-Supabase Postgres).
-- Supabase already provides the auth schema, auth.uid() and the anon /
-- authenticated / service_role roles. This stub recreates the minimum of that
-- surface so the very same migrations (and their row-level security) run in
-- PGlite on a laptop, in tests, or on a hosted Postgres such as Neon.
-- Never run this file against Supabase: the app detects Supabase and skips it.
-- It must also work for a database owner that is not a superuser (Neon's
-- default role), so nothing here may need superuser rights.

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    ), ''
  )::uuid
$$;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    begin
      create role service_role nologin bypassrls;
    exception when insufficient_privilege then
      create role service_role nologin; -- BYPASSRLS needs a superuser; the app never uses this role
    end;
  end if;
end $$;

-- The app switches to "authenticated" inside each request's transaction
-- (set local role authenticated), so the connecting role must be a member.
-- A superuser already can; on Neon the owner created the role and may grant it.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = current_user and rolsuper) then
    execute format('grant authenticated to %I', current_user);
  end if;
end $$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
