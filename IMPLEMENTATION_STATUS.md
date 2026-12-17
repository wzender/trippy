# Implementation status

Last updated: 2026-12-17 (Phase 1 finished; waiting to be deployed)

Legend: **Working** = implemented and tested locally · **Simulated** = stand-in, labelled in the
app · **Tested against a fake** = request and response handling tested with a stand-in for the
outside service; the real service is checked with the Test connection button in Settings ·
**Not built**.

## Phase 1 features

| Feature | Status | Notes |
| --- | --- | --- |
| Project infrastructure | Working | Next.js 16, TypeScript, Tailwind, vitest, ESLint; `npm run check` and `npm run build` pass |
| Database + security policies | Working | Supabase-style migrations with RLS run in PGlite and on Postgres 16 with a non-superuser owner |
| Hosting | Working (live) | Vercel Hobby + Neon free (DEPLOY.md). The Phase 1 finishing work below is not deployed yet |
| Sign-in | Working (Google tested against a fake) | Each person signs in with their own Google account (OpenID Connect with PKCE, `src/lib/auth/google.ts`). Owner takes over the original account so existing trips stay; family members get in with an invite link or `TRIPPY_ALLOWED_EMAILS`; everyone else is turned away. The shared password + traveller picker remains only until Google is set up |
| Trip creation / edit / duplicate / archive / delete | Working | Creating a trip with dates creates its days |
| Collaborative access | Working | Owner/editor/viewer, invite links (hashed, expiring, revocable), role changes, remove people |
| Daily itinerary management | Working | Add/edit/delete activities with all Phase 1 fields; timeline, list, calendar views |
| Drag-and-drop editing | Working | Reorders and reassigns times around fixed locked events; goes through validation and history |
| Locked events | Working | Can't be moved/deleted until unlocked (domain + AI layer + DB trigger); lock/unlock audited |
| Conflict detection | Working | Overlaps, arrival/departure, return deadline, buffers, opening hours, travel time, missing transport, meal window, budget, busy day |
| Map integration | Working without a key; Google tested against a fake | Schematic map and Google Maps links work. Places, Routes and the embed send the documented requests; the owner's Test connection button runs one real search and route once `GOOGLE_MAPS_API_KEY` is set |
| AI itinerary editing | Working (offline demo assistant); Anthropic tested against a fake | Claude (`claude-opus-5-5`) request shape, tool loop, error results and refusals are tested; Test connection sends one real request with the real tools. OpenAI written, untested |
| Change history and undo | Working | Every change recorded with author and audit log; the database itself refuses rewriting or deleting history and forging another person's entry |
| Live collaboration | Working | Online: Postgres LISTEN/NOTIFY over Neon's direct connection, delivered by server-sent events; pages drop the stream when hidden or idle 10 minutes and fall back to checking every 20 s. Locally: instant in-process events |
| Offline editing | Working (unit-tested; not yet tried on a phone) | Last copy of each trip kept on the phone (IndexedDB); edits made offline are checked against the rules, shown at once, and sent in order when back online. An edit to something another person changed meanwhile is held as a conflict to discard or try again |
| Security hardening | Working | Rate limits in Postgres (sign-in, password, assistant, edits, invites, connection tests, live streams); nonce-based Content Security Policy and security headers on every response |
| Responsive PWA | Working | Mobile bottom nav, desktop sidebar, manifest, icons, service worker keeping the app and last-seen pages |
| English + Hebrew, RTL | Working | Interface strings and validation messages. The offline demo assistant understands English commands only; real models answer in the user's language |
| Light / dark theme | Working | |
| Japan demo itinerary | Working | Seeded on first run; owner can reset it from Settings. Treated as user-provided, unverified data |
| Bookings, Live Interpreter, Audio Guides | Not built | Navigation shows "coming in a later phase"; database tables exist |

## Tests (`npm test`, 80 passing; 83 with a Postgres server)
- `tests/validation.test.ts`: scheduling rules and locked-event protection in the domain layer.
- `tests/database.test.ts`: RLS per role, DB trigger on locked items, manual apply + audit +
  realtime event + undo, AI propose → approve → undo, stale proposals, unsafe undo, invites,
  duplicate/delete.
- `tests/assistant.test.ts`: offline assistant end to end, locked and deadline refusals, viewer
  permissions, malformed and forbidden tool calls, maps fallback without invented durations.
- `tests/phase1.test.ts`: Google sign-in (authorization URL, ID token checks, code exchange, who
  may get in), session cookies, rate limits, append-only history in the database, offline edits
  (sent once, stale edits refused, outbox order and conflicts), live-update parsing, direct
  database address for listening, Content Security Policy.
- `tests/providers.test.ts`: Anthropic and Google Maps adapters against fakes of their APIs, and
  the Test connection checks without keys.
- `tests/postgres.test.ts` (needs `TEST_DATABASE_URL`): migrations, RLS and triggers on a real
  Postgres with a non-superuser owner. With `TRIPPY_TEST_BACKEND=postgres` all other database
  tests run against that server too.
- `tests/render.test.tsx`: main screens render with the demo trip in English and Hebrew.

Production server smoke test (local, `npm run build && npm start`): sign-in, trips, a trip page
with every script carrying the CSP nonce, the live event stream, an edit sent twice with one id
saved once, a stale offline edit refused with a conflict, Settings and Test connection.

Not yet covered: browser end-to-end tests (no headless browser here), Google sign-in against
Google itself, live updates across two Vercel instances on Neon, offline editing on a real phone.
These need the deployed site.

## Demo data caveats
Times, travel estimates, coordinates and opening hours in the Japan demo come from the sample
plan and approximate coordinates; none were independently verified. The app shows their source.
