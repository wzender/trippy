# Implementation status

Last updated: 2026-12-17 (Phase 1, local MVP)

Legend: **Working** = implemented and tested locally · **Simulated** = stand-in, labelled in the
app · **Written, untested** = code exists but has never run against the real service ·
**Not built**.

## Phase 1 features

| Feature | Status | Notes |
| --- | --- | --- |
| Project infrastructure | Working | Next.js 16, TypeScript, Tailwind, vitest, ESLint; `npm run check` and `npm run build` pass |
| Database + security policies | Working (local) | Supabase migration with RLS runs in PGlite; 17 database tests with owner/editor/viewer/outsider |
| Hosted database | Working (tested on real Postgres 16) | `DATABASE_URL` adapter (postgres.js), migrations applied automatically; same 45 tests pass against a non-superuser Postgres owner like Neon's. Not yet run on Neon or Supabase themselves |
| Online hosting | Ready, not yet deployed | Vercel + Neon (DEPLOY.md); production build and a production server against Postgres smoke-tested |
| Authentication | Simulated | Demo traveller picker; online behind a shared family password (`TRIPPY_ACCESS_PASSWORD`). Supabase Auth not built |
| Trip creation / edit / duplicate / archive / delete | Working | Creating a trip with dates creates its days |
| Collaborative access | Working | Owner/editor/viewer, invite links (hashed, expiring, revocable), role changes, remove people |
| Daily itinerary management | Working | Add/edit/delete activities with all Phase 1 fields; timeline, list, calendar views |
| Drag-and-drop editing | Working | Reorders and reassigns times around fixed locked events; goes through validation and history |
| Locked events | Working | Can't be moved/deleted until unlocked (domain + AI layer + DB trigger); lock/unlock audited |
| Conflict detection | Working | Overlaps, arrival/departure, return deadline, buffers, opening hours, travel time, missing transport, meal window, budget, busy day |
| Map integration | Partly simulated | Schematic map from stored coordinates + Google Maps links work. Google Places/Routes/Embed written, untested. Without a key, distances are straight-line and no travel time is invented |
| AI itinerary editing | Working with offline demo assistant (simulated); Anthropic and OpenAI written, untested | Proposals with previews, new/resolved issues, approve/reject/undo, stale-proposal protection |
| Change history and undo | Working | Every change (manual/AI/undo) recorded with author and audit log; undo refused if items changed afterwards |
| Live collaboration | Working | Locally instant (SSE + in-process bus); online every 20 s and on return to the app (polling). Supabase Realtime not built |
| Responsive PWA | Working (basic) | Mobile bottom nav, desktop sidebar, manifest, icons, service worker caching the shell. No offline editing |
| English + Hebrew, RTL | Working | Interface strings and validation messages. The offline demo assistant understands English commands only; real models answer in the user's language |
| Light / dark theme | Working | |
| Japan demo itinerary | Working | Seeded on first run; reset from Settings. Treated as user-provided, unverified data |
| Bookings, Live Interpreter, Audio Guides | Not built | Navigation shows "coming in a later phase"; database tables exist |

## Tests (`npm test`, 42 passing; 45 with a Postgres server)
- `tests/validation.test.ts`: scheduling rules and locked-event protection in the domain layer.
- `tests/database.test.ts`: RLS per role, DB trigger on locked items, manual apply + audit +
  realtime event + undo, AI propose → approve → undo, stale proposals, unsafe undo, invites,
  duplicate/delete.
- `tests/assistant.test.ts`: offline assistant end to end, locked and deadline refusals, viewer
  permissions, malformed and forbidden tool calls, maps fallback without invented durations.
- `tests/postgres.test.ts` (needs `TEST_DATABASE_URL`): two instances migrating an empty database
  at once, RLS per role and the locked-event trigger on a real Postgres with a non-superuser owner.
  With `TRIPPY_TEST_BACKEND=postgres` all other database tests run against that server too.
- `tests/render.test.tsx`: timeline, list, calendar, map, editor and proposal card render with the
  demo trip in English and Hebrew; viewers get no drag handles.

Not yet covered: browser end-to-end tests (no headless browser in this environment), offline sync
(not built), multi-server realtime.

## Demo data caveats
Times, travel estimates, coordinates and opening hours in the Japan demo come from the sample
plan and approximate coordinates; none were independently verified. The app shows their source.
