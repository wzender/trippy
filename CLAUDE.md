# Working on trippy.

Read ARCHITECTURE.md and IMPLEMENTATION_STATUS.md first.

## Rules that keep the product honest
- The itinerary database is the single source of truth. Every itinerary change, manual or AI,
  goes through the change-set pipeline in `src/lib/services/changeSets.ts`
  (simulate → validate → apply or propose → audit → undo). Never write itinerary rows directly
  from a route or the AI layer.
- Locked events: the AI can never modify, move, delete, lock or unlock them; people must unlock
  first. Enforced three times: `simulateChange` (domain), the AI tool layer (no `set_lock` op,
  source `ai` blocked on locked items) and the `protect_locked_items` database trigger. Keep all three.
- The AI uses structured tool calls (`src/lib/ai/tools.ts`), never SQL. AI changes are always
  proposals until a person approves them.
- Never present a mock or untested integration as operational. Anything simulated says so in the
  UI (`simulated: true` on providers, Settings → Services) and in IMPLEMENTATION_STATUS.md.
- Never invent travel times, routes or opening hours. Show the source and whether a value is an
  estimate. Straight-line distances are labelled as such and have no duration.
- Secrets live in server-only environment variables. Only `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`
  (a domain-restricted browser key) may reach the client.

## Code layout
- `supabase/migrations/` schema + RLS (also run by the local PGlite database). Add a new numbered
  migration; never edit one that has run on the live Neon database (0001 and, once deployed, 0002).
- `src/lib/domain/` pure logic (types, time, validation, change simulation). No I/O.
- `src/lib/services/` database access, always through `db.asUser(userId, …)` so RLS applies.
  `asService` is only for seeding, sign-in, rate limits and connection checks.
- `src/lib/auth/` sign-in (Google OIDC, accounts, session cookies). `src/lib/security/` rate limits
  and security headers; `src/proxy.ts` sets the per-request CSP nonce.
- `src/lib/realtime/` live updates (in-process bus, Postgres NOTIFY/LISTEN).
- `src/lib/client/offline.ts` the phone-side cache and outbox for offline edits.
- `src/lib/ai/` provider-independent assistant; `providers/` holds Anthropic, OpenAI and the mock.
- `src/lib/maps/` map provider abstraction (Google, none).
- `src/app/api/` route handlers (thin: parse with zod, call a service).
- `src/components/` client UI; all strings go through `src/lib/i18n/dictionaries.ts` (en + he).
  Use logical CSS (`ms-`, `me-`, `start`, `end`) so RTL works.

## Checks
Run `npm run check` and `npm run build` before committing. Add tests in `tests/` for any change to
validation, locked-event protection, permissions or the change pipeline.

## Deploying
Every push to `main` deploys to the live site the family uses. Work on a branch; merging to
`main` is the owner's decision.

## Insert with RLS
Don't use `insert … returning` on `trips`: the select policy runs before the owner row exists.
Generate the id in code (`randomUUID()`) instead.
