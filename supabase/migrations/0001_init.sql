-- trippy. initial schema
-- Runs unchanged on Supabase Postgres and, for local development and tests,
-- on PGlite (after supabase/local/00_auth_stub.sql).
--
-- Security model: every row belongs to a trip; access is decided by the
-- caller's row in trip_participants (owner / editor / viewer) through
-- row-level security. The application connects as a privileged role but runs
-- every user request as `authenticated` with the user's id in
-- request.jwt.claims, so these policies are always enforced.

-- ---------------------------------------------------------------------------
-- Profiles and preferences
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.user_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  locale text not null default 'en' check (locale in ('en', 'he')),
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  preferred_languages text[] not null default array['en'],
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'traveller'), '@', 1)))
  on conflict (id) do nothing;
  insert into public.user_preferences (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Trips and access
-- ---------------------------------------------------------------------------

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  description text,
  start_date date,
  end_date date,
  default_currency text not null default 'USD',
  default_language text not null default 'en',
  default_timezone text not null default 'UTC',
  cover_image_url text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.trip_participants (
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  joined_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index trip_participants_user_idx on public.trip_participants (user_id);

create table public.trip_invites (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  token_hash text not null unique,
  created_by uuid references public.profiles (id) on delete set null,
  expires_at timestamptz not null default now() + interval '14 days',
  max_uses int not null default 10 check (max_uses > 0),
  uses int not null default 0,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index trip_invites_trip_idx on public.trip_invites (trip_id);

-- Role lookup used by every policy. SECURITY DEFINER so the policies on
-- trip_participants itself do not recurse.
create or replace function public.trip_role(p_trip_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.trip_participants
  where trip_id = p_trip_id and user_id = auth.uid()
$$;

create or replace function public.can_read_trip(p_trip_id uuid) returns boolean
language sql stable as $$ select public.trip_role(p_trip_id) is not null $$;

create or replace function public.can_edit_trip(p_trip_id uuid) returns boolean
language sql stable as $$ select coalesce(public.trip_role(p_trip_id) in ('owner', 'editor'), false) $$;

create or replace function public.is_trip_owner(p_trip_id uuid) returns boolean
language sql stable as $$ select coalesce(public.trip_role(p_trip_id) = 'owner', false) $$;

-- The creator of a trip becomes its owner.
create or replace function public.handle_new_trip() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into public.trip_participants (trip_id, user_id, role)
    values (new.id, new.created_by, 'owner') on conflict do nothing;
  end if;
  return new;
end $$;

create trigger on_trip_created after insert on public.trips
  for each row execute function public.handle_new_trip();

-- Accept an invitation by its raw token. The token itself is never stored.
create or replace function public.accept_trip_invite(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_invite public.trip_invites;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  select * into v_invite from public.trip_invites
   where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
   for update;
  if not found then raise exception 'invite not found' using errcode = 'P0002'; end if;
  if v_invite.revoked_at is not null or v_invite.expires_at < now() or v_invite.uses >= v_invite.max_uses then
    raise exception 'invite is no longer valid' using errcode = '22023';
  end if;
  -- Never downgrade an existing participant (e.g. an owner opening a viewer link).
  insert into public.trip_participants (trip_id, user_id, role)
  values (v_invite.trip_id, v_uid, v_invite.role)
  on conflict (trip_id, user_id) do nothing;
  update public.trip_invites set uses = uses + 1 where id = v_invite.id;
  return v_invite.trip_id;
end $$;

-- ---------------------------------------------------------------------------
-- Places and itinerary
-- ---------------------------------------------------------------------------

create table public.destinations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  name text not null,
  country text,
  timezone text,
  start_date date,
  end_date date,
  sort_order int not null default 0
);
create index destinations_trip_idx on public.destinations (trip_id);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  name text not null,
  address text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  coordinates_source text,              -- e.g. 'google_places', 'user', 'approximate'
  website text,
  phone text,
  provider_place_id text,
  -- {"weekly": {"mon": [["09:00","17:00"]], ...}, "notes": "..."}
  opening_hours jsonb,
  opening_hours_source text,
  opening_hours_verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index locations_trip_idx on public.locations (trip_id);

create table public.itinerary_days (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  date date not null,
  timezone text not null default 'UTC',
  title text,
  notes text,
  destination_id uuid references public.destinations (id) on delete set null,
  unique (trip_id, date)
);
create index itinerary_days_trip_idx on public.itinerary_days (trip_id, date);

create table public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  day_id uuid not null references public.itinerary_days (id) on delete cascade,
  title text not null check (length(title) between 1 and 300),
  category text not null default 'other' check (category in (
    'attraction', 'museum', 'restaurant', 'hotel', 'flight', 'cruise', 'train',
    'car_rental', 'shopping', 'walking', 'transportation', 'free_time', 'other')),
  start_time time,
  end_time time,
  position int not null default 0,
  location_id uuid references public.locations (id) on delete set null,
  admission_fee text,
  reservation_info text,
  notes text,
  transport_mode text check (transport_mode in ('walk', 'drive', 'taxi', 'transit', 'train', 'shuttle', 'ferry', 'flight', 'other')),
  est_travel_minutes int check (est_travel_minutes >= 0),
  estimated_cost numeric(12, 2) check (estimated_cost >= 0),
  cost_currency text,
  priority text not null default 'normal' check (priority in ('must', 'high', 'normal', 'low')),
  status text not null default 'planned' check (status in ('idea', 'planned', 'booked', 'confirmed', 'done', 'cancelled')),
  is_locked boolean not null default false,
  lock_reason text,
  anchor text check (anchor in ('arrival', 'departure')),   -- arrivals/departures the day is built around
  data_source text,                                       -- where the times came from
  version int not null default 1,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time is null or start_time is null or end_time >= start_time)
);
create index itinerary_items_day_idx on public.itinerary_items (day_id, start_time, position);
create index itinerary_items_trip_idx on public.itinerary_items (trip_id);

-- Locked events can never be rescheduled or deleted while locked. Unlocking is
-- a separate, explicit, audited change. This is the database's last line of
-- defence behind the application's own validation.
create or replace function public.protect_locked_items() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.is_locked then
      raise exception 'locked event "%" cannot be deleted; unlock it first', old.title using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.is_locked and new.is_locked and (
       new.start_time is distinct from old.start_time
    or new.end_time is distinct from old.end_time
    or new.day_id is distinct from old.day_id) then
    raise exception 'locked event "%" cannot be rescheduled; unlock it first', old.title using errcode = 'P0001';
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

create trigger itinerary_items_protect_locked
  before update or delete on public.itinerary_items
  for each row execute function public.protect_locked_items();

create table public.transport_segments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  from_item_id uuid not null references public.itinerary_items (id) on delete cascade,
  to_item_id uuid not null references public.itinerary_items (id) on delete cascade,
  mode text not null check (mode in ('walk', 'drive', 'taxi', 'transit', 'train', 'shuttle', 'ferry', 'flight', 'other')),
  duration_minutes int check (duration_minutes >= 0),
  distance_meters int check (distance_meters >= 0),
  source text not null,                 -- 'user', 'google_routes', ...
  is_verified boolean not null default false,
  verified_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  unique (from_item_id, to_item_id, mode)
);
create index transport_segments_trip_idx on public.transport_segments (trip_id);

create table public.scheduling_constraints (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  day_id uuid references public.itinerary_days (id) on delete cascade,  -- null = whole trip
  kind text not null check (kind in (
    'return_by', 'meal_window', 'min_buffer_minutes', 'max_daily_walking_km',
    'max_daily_budget', 'max_active_hours', 'preferred_transport', 'accessibility')),
  params jsonb not null default '{}'::jsonb,
  is_hard boolean not null default false,
  description text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index scheduling_constraints_trip_idx on public.scheduling_constraints (trip_id);

-- ---------------------------------------------------------------------------
-- Bookings, attachments and expenses (schema now, features in Phase 2)
-- ---------------------------------------------------------------------------

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  item_id uuid references public.itinerary_items (id) on delete set null,
  kind text not null check (kind in ('flight', 'hotel', 'cruise', 'train', 'car_rental', 'attraction', 'restaurant', 'other')),
  provider text,
  confirmation_code text,
  starts_at timestamptz,
  ends_at timestamptz,
  details jsonb not null default '{}'::jsonb,
  extracted_by_ai boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index bookings_trip_idx on public.bookings (trip_id);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  item_id uuid references public.itinerary_items (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  kind text not null default 'file' check (kind in ('file', 'photo', 'document')),
  storage_path text not null,
  file_name text,
  mime_type text,
  size_bytes bigint,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index attachments_trip_idx on public.attachments (trip_id);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  item_id uuid references public.itinerary_items (id) on delete set null,
  description text not null,
  category text,
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null,
  fx_rate numeric(18, 8),
  fx_source text,
  fx_timestamp timestamptz,
  paid_by uuid references public.profiles (id) on delete set null,
  split jsonb not null default '[]'::jsonb,
  spent_on date,
  is_planned boolean not null default false,
  created_at timestamptz not null default now()
);
create index expenses_trip_idx on public.expenses (trip_id);

-- ---------------------------------------------------------------------------
-- AI conversations, change sets and audit log
-- ---------------------------------------------------------------------------

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text,
  provider text,
  created_at timestamptz not null default now()
);
create index ai_conversations_trip_idx on public.ai_conversations (trip_id, user_id);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  trip_id uuid not null references public.trips (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  change_set_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, created_at);

-- Every itinerary change - manual, AI, undo - is a change set. AI change sets
-- start as 'proposed' and are only applied after a person approves them.
create table public.change_sets (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  source text not null check (source in ('manual', 'ai', 'undo', 'import', 'system')),
  status text not null check (status in ('proposed', 'applied', 'rejected', 'undone', 'failed', 'superseded')),
  summary text not null,
  ops jsonb not null,
  inverse_ops jsonb,
  expected_versions jsonb not null default '{}'::jsonb,
  validation jsonb not null default '{}'::jsonb,
  conversation_id uuid references public.ai_conversations (id) on delete set null,
  undoes_change_set_id uuid references public.change_sets (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz
);
create index change_sets_trip_idx on public.change_sets (trip_id, created_at desc);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  trip_id uuid not null references public.trips (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  source text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  change_set_id uuid references public.change_sets (id) on delete set null,
  created_at timestamptz not null default now()
);
create index audit_logs_trip_idx on public.audit_logs (trip_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Live interpreter and audio guides (schema now, features in Phases 3-4)
-- ---------------------------------------------------------------------------

create table public.interpreter_sessions (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  item_id uuid references public.itinerary_items (id) on delete set null,
  host_id uuid not null references public.profiles (id) on delete cascade,
  source_language text not null,
  status text not null default 'live' check (status in ('live', 'paused', 'ended')),
  join_code text unique,
  transcript_retention_days int not null default 7,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.interpreter_participants (
  session_id uuid not null references public.interpreter_sessions (id) on delete cascade,
  trip_id uuid not null references public.trips (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  target_language text not null,
  output_mode text not null default 'text' check (output_mode in ('text', 'audio', 'text_audio')),
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

create table public.transcript_segments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.interpreter_sessions (id) on delete cascade,
  trip_id uuid not null references public.trips (id) on delete cascade,
  seq int not null,
  language text not null,
  text text not null,
  started_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, seq)
);

create table public.translations (
  id uuid primary key default gen_random_uuid(),
  segment_id uuid not null references public.transcript_segments (id) on delete cascade,
  trip_id uuid not null references public.trips (id) on delete cascade,
  target_language text not null,
  text text not null,
  is_explanation boolean not null default false,
  created_at timestamptz not null default now(),
  unique (segment_id, target_language, is_explanation)
);

create table public.audio_assets (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  item_id uuid references public.itinerary_items (id) on delete set null,
  kind text not null check (kind in ('guide', 'translation')),
  language text not null,
  voice text,
  content_hash text not null,           -- identical guides are generated once
  storage_path text not null,
  duration_seconds int,
  created_at timestamptz not null default now(),
  unique (trip_id, content_hash)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.trips enable row level security;
alter table public.trip_participants enable row level security;
alter table public.trip_invites enable row level security;

create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.trip_participants mine
    join public.trip_participants theirs on theirs.trip_id = mine.trip_id
    where mine.user_id = auth.uid() and theirs.user_id = profiles.id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy prefs_all on public.user_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy trips_select on public.trips for select to authenticated using (public.can_read_trip(id));
create policy trips_insert on public.trips for insert to authenticated with check (created_by = auth.uid());
create policy trips_update on public.trips for update to authenticated
  using (public.can_edit_trip(id)) with check (public.can_edit_trip(id));
create policy trips_delete on public.trips for delete to authenticated using (public.is_trip_owner(id));

create policy participants_select on public.trip_participants for select to authenticated using (public.can_read_trip(trip_id));
create policy participants_insert on public.trip_participants for insert to authenticated with check (public.is_trip_owner(trip_id));
create policy participants_update on public.trip_participants for update to authenticated
  using (public.is_trip_owner(trip_id)) with check (public.is_trip_owner(trip_id));
-- Owners manage everyone; anyone may leave a trip themselves.
create policy participants_delete on public.trip_participants for delete to authenticated
  using (public.is_trip_owner(trip_id) or user_id = auth.uid());

create policy invites_owner on public.trip_invites for all to authenticated
  using (public.is_trip_owner(trip_id)) with check (public.is_trip_owner(trip_id));

-- Every remaining trip-scoped table: participants read, owners/editors write.
do $$
declare t text;
begin
  foreach t in array array[
    'destinations', 'locations', 'itinerary_days', 'itinerary_items', 'transport_segments',
    'scheduling_constraints', 'bookings', 'attachments', 'expenses', 'change_sets',
    'interpreter_sessions', 'interpreter_participants', 'transcript_segments', 'translations', 'audio_assets']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_read_trip(trip_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.can_edit_trip(trip_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.can_edit_trip(trip_id)) with check (public.can_edit_trip(trip_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.can_edit_trip(trip_id))', t || '_delete', t);
  end loop;
end $$;

-- Conversations with the assistant are private to the person who had them.
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
create policy ai_conversations_own on public.ai_conversations for all to authenticated
  using (user_id = auth.uid() and public.can_read_trip(trip_id))
  with check (user_id = auth.uid() and public.can_read_trip(trip_id));
create policy ai_messages_own on public.ai_messages for all to authenticated
  using (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = auth.uid()))
  with check (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = auth.uid()));

-- The audit log is append-only for editors and readable by participants.
alter table public.audit_logs enable row level security;
create policy audit_select on public.audit_logs for select to authenticated using (public.can_read_trip(trip_id));
create policy audit_insert on public.audit_logs for insert to authenticated with check (public.can_edit_trip(trip_id));

-- ---------------------------------------------------------------------------
-- Grants (Supabase grants these by default; explicit for portability)
-- ---------------------------------------------------------------------------

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke update, delete on public.audit_logs from authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.handle_new_user() from public, authenticated;
revoke execute on function public.handle_new_trip() from public, authenticated;
