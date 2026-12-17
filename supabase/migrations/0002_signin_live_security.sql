-- Phase 1 completion: personal sign-in, live updates, offline sync and tighter security.
-- Never edit this file once it has been applied; add a new numbered migration instead.

-- ---------------------------------------------------------------------------
-- Personal sign-in
-- ---------------------------------------------------------------------------

-- Which outside sign-in (for now only Google) belongs to which trippy. user.
-- Only the server's sign-in code reads or writes it (no policies, so `authenticated` sees nothing).
create table public.user_identities (
  provider text not null check (provider in ('google')),
  subject text not null,                 -- the provider's stable user id ("sub")
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz not null default now(),
  primary key (provider, subject)
);
create index user_identities_user_idx on public.user_identities (user_id);
alter table public.user_identities enable row level security;
revoke all on public.user_identities from authenticated, anon;

-- Lets the sign-in check an invite link before the person has an account.
-- Returns true only for an invite that can still be used. Never reveals which trip.
create or replace function public.invite_is_usable(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_invites
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
      and revoked_at is null and expires_at > now() and uses < max_uses)
$$;
revoke execute on function public.invite_is_usable(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rate limits (kept in the database so they hold across serverless instances)
-- ---------------------------------------------------------------------------

create table public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from authenticated, anon;

-- ---------------------------------------------------------------------------
-- Results of the owner's "Test connection" checks of outside services
-- ---------------------------------------------------------------------------

create table public.service_checks (
  service text primary key check (service in ('ai', 'maps')),
  ok boolean not null,
  detail text not null,
  checked_at timestamptz not null default now(),
  checked_by uuid references auth.users (id) on delete set null
);
alter table public.service_checks enable row level security;
revoke all on public.service_checks from authenticated, anon;

-- ---------------------------------------------------------------------------
-- Offline edits: a phone sends each saved-offline edit with an id it made up, so a
-- retry after a lost connection can never apply the same edit twice.
-- ---------------------------------------------------------------------------

alter table public.change_sets add column client_change_id uuid;
create unique index change_sets_client_change_idx on public.change_sets (trip_id, client_change_id)
  where client_change_id is not null;

-- ---------------------------------------------------------------------------
-- Change history can't be rewritten (SECURITY.md: "change_sets editable by editors")
-- ---------------------------------------------------------------------------

drop policy if exists change_sets_insert on public.change_sets;
drop policy if exists change_sets_update on public.change_sets;
drop policy if exists change_sets_delete on public.change_sets;

-- Editors record their own changes only, as applied edits or as proposals.
create policy change_sets_insert on public.change_sets for insert to authenticated with check (
  public.can_edit_trip(trip_id) and created_by = auth.uid()
  and ((status = 'proposed' and decided_by is null and decided_at is null)
    or (status = 'applied' and decided_by = auth.uid())));
-- Editors may only move a change along its lifecycle (checked by the trigger below).
create policy change_sets_update on public.change_sets for update to authenticated
  using (public.can_edit_trip(trip_id)) with check (public.can_edit_trip(trip_id));
-- No delete policy: history is kept. (Deleting a whole trip still removes it, by cascade.)
revoke delete on public.change_sets from authenticated;

create or replace function public.guard_change_set_update() returns trigger
language plpgsql as $$
begin
  -- Only people's requests are limited; the server's own maintenance runs as another role.
  if current_user <> 'authenticated' then return new; end if;
  if new.trip_id is distinct from old.trip_id or new.source is distinct from old.source
     or new.summary is distinct from old.summary or new.ops is distinct from old.ops
     or new.expected_versions is distinct from old.expected_versions
     or new.conversation_id is distinct from old.conversation_id
     or new.undoes_change_set_id is distinct from old.undoes_change_set_id
     or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at
     or new.client_change_id is distinct from old.client_change_id then
    raise exception 'change history can''t be rewritten' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if not ((old.status = 'proposed' and new.status in ('applied', 'rejected', 'superseded'))
         or (old.status = 'applied' and new.status = 'undone')) then
      raise exception 'a change can''t go from % to %', old.status, new.status using errcode = '42501';
    end if;
  end if;
  -- What was undone and how a proposal was checked can only be set when a proposal is decided.
  if old.status <> 'proposed' and (new.inverse_ops is distinct from old.inverse_ops
       or new.validation is distinct from old.validation or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at) then
    raise exception 'change history can''t be rewritten' using errcode = '42501';
  end if;
  if old.status = 'proposed' and new.status <> 'proposed' and new.decided_by is distinct from auth.uid() then
    raise exception 'a decision must be recorded as your own' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger change_sets_guard before update on public.change_sets
  for each row execute function public.guard_change_set_update();

-- The audit log records the real actor.
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (public.can_edit_trip(trip_id) and actor_id = auth.uid());
