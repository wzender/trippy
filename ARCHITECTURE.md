# Architecture

## Overview

```
Browser (Next.js client components, PWA shell)
   │  fetch JSON            ▲ Server-Sent Events (trip changed / proposal made)
   ▼                        │
Next.js route handlers (src/app/api)  ──►  realtime bus (in-process EventEmitter)
   │
   ├─ services (src/lib/services)   trips, participants, invites, change sets, seed
   │     └─ db.asUser(userId)  ─►  Postgres transaction with request.jwt.claims + role authenticated
   │                                → row-level security + triggers decide what is allowed
   ├─ domain (src/lib/domain)       pure TypeScript: validation, change simulation, reordering
   ├─ AI (src/lib/ai)               provider interface + tool layer → change-set pipeline
   └─ maps (src/lib/maps)           provider interface (Google | none)
```

Stack: Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, zod, dnd-kit,
lucide icons, vitest. Supabase Postgres schema with RLS (`supabase/migrations`).

## Database: one schema, two runtimes

`src/lib/db` exposes `Database.asUser(userId, fn)` and `asService(fn)`.

- **Local (default):** PGlite, a real Postgres compiled to WebAssembly, runs inside the Next.js
  server. It runs `supabase/local/00_auth_stub.sql` (a minimal `auth` schema with `auth.uid()`,
  `auth.users` and the `authenticated` role) and then the same migrations Supabase would.
- **Hosted Postgres:** `DATABASE_URL` (or `SUPABASE_DB_URL` / `POSTGRES_URL` / `NETLIFY_DATABASE_URL`)
  switches to postgres.js. On first use it applies the migrations itself under an advisory lock.
  On a plain Postgres (Neon) it runs the auth stub first, which needs no superuser rights; on
  Supabase (detected by the `supabase_admin` role) it skips the stub. Tested against a real
  Postgres 16 with a non-superuser owner; not yet run against Supabase itself.
- On a serverless host (Vercel, Netlify) without a database URL the app refuses to start rather
  than keep data on a temporary disk. See DEPLOY.md.

`asUser` opens a transaction, sets `request.jwt.claims` to `{"sub": userId, "role": "authenticated"}`
and `set local role authenticated`, exactly like Supabase's PostgREST does. So permissions are
enforced by Postgres policies, not only by application code. Tests prove a viewer can't write even
with raw SQL.

Why not Supabase from day one: there were no credentials, and the spec asks for a working local
MVP. PGlite keeps the real schema and policies under test without any external service.

## The change-set pipeline (single path for every itinerary change)

`src/lib/services/changeSets.ts` + `src/lib/domain/changes.ts`

1. **Ops.** A change is a list of typed operations: `create_item`, `update_item`, `move_item`,
   `delete_item`, `set_lock` (validated with zod).
2. **Simulate.** `simulateChange(state, ops, source)` applies the ops to an in-memory copy and
   returns: op errors (unknown item, locked item, AI touching a lock), issues before/after,
   issues **introduced** and **resolved**, a preview per op, inverse ops for undo, and the
   version of every item it read.
3. **Validate.** `validateItinerary` checks overlaps (and overlaps with locked events), items
   before arrival / after departure, return-to-port deadline, minimum buffers, opening hours,
   travel time between places, missing transport, meal windows, budget and busy days.
   Errors block; warnings and info are shown.
4. **Apply or propose.** Manual changes are applied at once if nothing blocks. AI changes are
   stored as `proposed`; a person approves or rejects. Approval re-simulates against the current
   itinerary and marks the proposal `superseded` if anything it read has changed (optimistic
   versioning via `itinerary_items.version`).
5. **Audit.** Every applied op writes an `audit_logs` row (actor, source manual/ai/undo, before/after).
6. **Undo.** Undo applies the stored inverse ops as a new change set (`source = undo`), and is
   refused if the affected items changed afterwards.
7. **Notify.** The realtime bus publishes the event (and a Postgres NOTIFY when hosted); open browsers refetch through SSE.

Locked events are protected in the domain layer, the AI tool layer and by the
`protect_locked_items` trigger in Postgres.

## AI assistant

`src/lib/ai/assistant.ts` stores conversations (`ai_conversations`, `ai_messages`, private to
their author), builds a system prompt with the itinerary, and runs a provider with these tools
(`src/lib/ai/tools.ts`):

| Tool | Does |
| --- | --- |
| `get_itinerary` | The trip as compact JSON, including locks, constraints and data sources |
| `check_issues` | Current validation issues |
| `search_places` | Map provider search (returns "not configured" without a key) |
| `estimate_route` | Map provider estimate; without a key, straight-line distance with **no** duration |
| `propose_changes` | Runs the pipeline as source `ai` and stores a proposal; never applies |

Providers (`src/lib/ai/providers`): **Anthropic** (Messages API with a manual tool loop, model
`ANTHROPIC_MODEL` default `claude-opus-5-5`, server-side refusal fallback enabled), **OpenAI**
(Chat Completions function calling, model from `OPENAI_MODEL`), and **mock**, the offline demo
assistant, a rule-based parser for a few English commands, labelled simulated everywhere.
Adding a provider means implementing `AiProvider.respond`.

## Maps

`MapProvider` with `searchPlaces` and `route`. `google` uses Places API (New) text search and the
Routes API with a server key. `none` returns nothing for search and a straight-line distance with
`durationMinutes: null` for routes. The map screen draws a schematic from stored coordinates and
links out to Google Maps (no key needed); an embedded Google map appears only with a browser key.

## Realtime

`realtimeMode()` in `src/lib/realtime/bus.ts` picks one of three:

- `sse` (one server process, local development): the in-process EventEmitter feeds
  `GET /api/trips/:id/events` (server-sent events).
- `live` (hosted Postgres with a direct connection): after a change commits, `publish()` sends a
  Postgres `NOTIFY trippy_events` with the trip id (no content) and the sending instance's id.
  Each serverless instance with an open stream holds one shared `LISTEN` connection on the
  unpooled URL (`src/lib/realtime/listener.ts`, `listenDatabaseUrl()`), passes notifications to
  its streams and closes the connection 30 s after the last stream ends. Streams close after
  270 s (inside Vercel's 300 s limit) and the browser reconnects after 2 s.
- `poll` (no direct connection, or `TRIPPY_REALTIME=poll`): the SSE route answers 204 and pages
  re-fetch every 20 s while visible.

In the browser (`TripProvider`) a stream is open only while the page is visible and has been
touched in the last 10 minutes; otherwise it checks every 20 s. After any reconnect it re-fetches
once, so nothing is missed while the stream was down. Events only say "this trip changed"; the
page then loads the trip through RLS as usual.

## Offline editing

`src/lib/client/offline.ts` keeps, in IndexedDB on the phone, the last trip state loaded and an
outbox of edits made without a connection. An offline edit is simulated with the same domain
code the server uses (`simulateChange`), refused at once if it breaks a rule, otherwise shown
immediately (the outbox is replayed on top of the last server state) and stored with a
`clientChangeId` and the item versions it was made against. When the browser is back online the
outbox is sent in order. The server saves a given `clientChangeId` once (unique index) and refuses
an edit whose items changed meanwhile (409 with `conflict`); the page then shows that edit with
**Try again** (re-checked against the current trip) and **Discard**. Later edits wait behind it.
The service worker keeps the app's files and the last copy of each page, so the trip opens offline.

## Auth

An HMAC-signed `trippy_session` cookie (`<userId>.<expiry>.<mac>`, 30 days). Modes
(`signInMode()` in `src/lib/auth/session.ts`):

- `google`: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` set. `/api/auth/google` starts an
  OpenID Connect authorization-code flow with PKCE (state, nonce and verifier in a signed
  10-minute cookie); `/api/auth/google/callback` swaps the code for the ID token directly with
  Google, checks its claims (`src/lib/auth/google.ts`) and finds or creates the account
  (`src/lib/auth/accounts.ts`, table `user_identities`). New accounts only for the owner, allowed
  addresses or a usable invite link (`next=/invite/<token>` is carried through the round trip).
- `password`: shared `TRIPPY_ACCESS_PASSWORD`, then pick a demo traveller (before Google is set up).
- `local`: no hosted database; pick a demo traveller.
- `off`: hosted without either; sign-in refused.

`withUser` in `src/lib/auth/api.ts` turns the cookie into a user for every route handler.
`isAdmin` (the owner email in `google` mode) gates the demo reset and Test connection.

## Security headers and limits

`src/proxy.ts` gives each page a Content Security Policy with a fresh nonce (Next.js adds it to
its own scripts; the root layout adds it to the theme script). `next.config.ts` adds the other
security headers to every response. Rate limits (`src/lib/security/rateLimit.ts`) are fixed
windows in the `rate_limits` table, so they hold across serverless instances.

## UI

App Router groups: `(app)` requires a user and renders `AppShell` (sidebar on desktop, bottom nav
on mobile). Trip pages share `TripProvider` (state, issues, live flag, offline outbox, `applyChange`, `undo`).
Itinerary views: timeline (drag and drop with dnd-kit; locked items are fixed), list, calendar
(hour grid) and map. i18n: `src/lib/i18n/dictionaries.ts` (English, Hebrew), locale in a cookie,
`<html dir="rtl">` for Hebrew. Theme: light/dark/system in localStorage. PWA: `app/manifest.ts`,
`public/sw.js` (cache static assets and last-seen pages; production only; never API responses).
