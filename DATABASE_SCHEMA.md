# Database schema

Source of truth: `supabase/migrations/0001_init.sql` (Postgres, Supabase-compatible). Locally the
same file runs in PGlite after `supabase/local/00_auth_stub.sql`, which provides the parts of
Supabase's `auth` schema the migration uses (`auth.users`, `auth.uid()`, role `authenticated`).

## Identity and access

| Table | Purpose | Notes |
| --- | --- | --- |
| `profiles` | One row per user (display name, avatar) | Created by trigger `on_auth_user_created` from `auth.users` |
| `user_preferences` | Locale (en/he), theme, languages | Own row only |
| `trips` | Name, dates, currency, language, time zone, status active/archived | `handle_new_trip` trigger adds the creator as owner |
| `trip_participants` | (trip, user, role owner/editor/viewer) | Only owners add, change or remove; a trip keeps at least one owner (service check) |
| `trip_invites` | Invite links: role, **SHA-256 hash** of the token, expiry (14 days), max uses, revoked | Raw token shown once; `accept_trip_invite(token)` (security definer) validates and joins |

Helper functions used by policies (security definer, `search_path` pinned):
`trip_role(trip)`, `can_read_trip(trip)`, `can_edit_trip(trip)` (owner or editor), `is_trip_owner(trip)`.

## Itinerary

| Table | Purpose |
| --- | --- |
| `destinations` | Stops of a trip (name, country, time zone, dates) |
| `locations` | Places: address, coordinates + `coordinates_source`, website, phone, provider place id, `opening_hours` JSON (`{"weekly": {"mon": [["09:00","17:00"]]}}`) + `opening_hours_source` + `opening_hours_verified_at` |
| `itinerary_days` | One row per date (unique per trip), time zone |
| `itinerary_items` | Activities: title, category, start/end time, position, location, admission, reservation, notes, transport mode + estimated travel minutes, cost + currency, priority, status, **`is_locked` + `lock_reason`**, `anchor` (arrival/departure), `data_source`, **`version`** |
| `transport_segments` | Travel between two items with mode, duration, distance, `source`, `is_verified`, `verified_at` |
| `scheduling_constraints` | Per day or trip: `return_by`, `meal_window`, `min_buffer_minutes`, `max_daily_walking_km`, `max_daily_budget`, `max_active_hours`, `preferred_transport`, `accessibility`; `params` JSON; `is_hard` (errors vs warnings) |

Trigger `itinerary_items_protect_locked` (before update/delete): a locked item can't be deleted
or have its date/start/end changed while it stays locked; every update bumps `version` and
`updated_at` (used to detect stale AI proposals and unsafe undo).

## Changes, AI and audit

| Table | Purpose |
| --- | --- |
| `change_sets` | Every itinerary change: `source` (manual, ai, undo, import, system), `status` (proposed, applied, rejected, undone, failed, superseded), summary, `ops`, `inverse_ops`, `expected_versions`, `validation` (previews, introduced/resolved issues), conversation, `undoes_change_set_id`, `client_change_id` (an offline edit's own id, unique per trip), created/decided by and at. Append-only for people: trigger `guard_change_set_update` allows only status moves forward and the deciding fields |
| `audit_logs` | Append-only per-op log: actor, source, action, entity, before/after JSON, change set. `update`/`delete` revoked from `authenticated` |
| `ai_conversations` / `ai_messages` | Assistant chats; messages link to the change sets they proposed. **Private to their author** |
| `user_identities` | Google accounts linked to trippy. accounts: provider, subject (Google's user id), user, email, first and last sign-in. Server only |
| `rate_limits` | Request counts per key and time window for the rate limits. Server only |
| `service_checks` | Latest Test connection result for the assistant and maps. Server only |

Migration `0002_signin_live_security.sql` adds the last three tables and the change-history rules.

## Later phases (tables exist, no features yet)

`bookings`, `attachments`, `expenses` (Phase 2); `interpreter_sessions`, `interpreter_participants`,
`transcript_segments`, `translations` (Phase 3); `audio_assets` (Phase 4). All trip-scoped with
the standard policies below.

## Row-level security

RLS is enabled on every table.

- `trips`: select if participant; insert only with `created_by = auth.uid()`; update owners and
  editors; delete owners.
- `trip_participants`: select if participant; insert/update/delete owners (a user may also
  remove themselves).
- `trip_invites`: owners only.
- Every trip-scoped table (destinations, locations, days, items, segments, constraints,
  bookings, attachments, expenses, interpreter and audio tables): select for participants,
  insert/update/delete for owners and editors.
- `change_sets`: select for participants; insert for owners and editors only as themselves
  (`created_by = auth.uid()`), either proposed and undecided or applied and decided by themselves;
  update for owners and editors, limited by the `guard_change_set_update` trigger (no changing what
  a change did or who made it; proposed → applied/rejected/superseded, applied → undone); no delete.
- `ai_conversations`, `ai_messages`: only the author, and only while they can read the trip.
- `audit_logs`: select for participants, insert for editors only with `actor_id = auth.uid()`,
  no update/delete.
- `user_identities`, `rate_limits`, `service_checks`: no access for signed-in people; only the
  server's own connection uses them. `invite_is_usable(token)` (security definer, server only)
  tells sign-in whether an invite link still works.

`tests/database.test.ts` runs these policies against a real Postgres (PGlite) with each demo role.
