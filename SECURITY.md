# Security

## Secrets
- All API keys are server-only environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
  `GOOGLE_MAPS_API_KEY`, `DATABASE_URL`, `TRIPPY_ACCESS_PASSWORD`, `LOCAL_AUTH_SECRET`). They are read only in route
  handlers and server modules and are never sent to the browser.
- The one browser-visible key is `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`, meant for the Maps Embed
  API. Restrict it in Google Cloud to that API and to your domain(s).
- `.env*` files are git-ignored except `.env.example`, which holds no values.

## Authentication
- There are no personal accounts yet. People pick one of the demo travellers and the choice is
  kept in an HMAC-signed, httpOnly, SameSite=Lax cookie (Secure in production).
- **Locally** no password is asked.
- **Online** (`DATABASE_URL` set or on a serverless host) sign-in is refused unless
  `TRIPPY_ACCESS_PASSWORD` is set. Then everyone types that shared password first; it is compared
  in constant time, a wrong guess waits one second, and the password is mixed into the cookie
  key, so changing it signs everyone out. Anyone with the password can act as any traveller,
  including the owner. Treat it like a house key.
- The cookie key is `LOCAL_AUTH_SECRET` if set, otherwise derived from `DATABASE_URL` (a secret).
- Production sign-in with personal accounts (Supabase Auth) is not built yet.

## Authorization
- Every request runs its queries inside a transaction as the signed-in user with role
  `authenticated`, so Postgres row-level security decides what is visible and writable
  (DATABASE_SCHEMA.md). Application checks (e.g. "viewer can't edit") are a second layer.
- Invite tokens are 24 random bytes; only a SHA-256 hash is stored. Links expire after 14 days,
  have a use limit and can be revoked.
- Assistant conversations are private to their author.

## Itinerary integrity
- Locked events cannot be moved or deleted by anyone without first unlocking them, enforced in
  the domain layer, the AI tool layer and a database trigger.
- The AI can never apply changes. It can only create proposals through structured tools; it has
  no SQL access and no way to lock or unlock. Approval re-validates against the current itinerary
  and rejects stale proposals.
- Every applied change is in `change_sets` and `audit_logs` with actor and source (manual/AI/undo).

## AI safety
- Content the model reads (itinerary text, place names, notes) is treated as data; tool inputs
  are validated with zod before use, and invalid operations are returned as errors.
- The Anthropic provider handles `refusal` stop reasons and enables server-side fallback.
- The offline demo assistant is labelled simulated in the UI and in Settings.

## Known gaps (Phase 1)
- No personal accounts: one shared password online. No rate limiting beyond a one-second delay on
  wrong passwords; no rate limiting on the assistant or invite endpoints.
- Editors can technically update or delete `change_sets` rows through the database (policy is
  "editors may write trip data"); history tampering is possible for editors with direct DB access.
  Tighten to insert-only plus status transitions via a security-definer function before launch.
- Realtime events are in-process; any participant of a trip receives that trip's events, nothing else.
- No Content-Security-Policy headers yet.
- Supabase, Anthropic, OpenAI and Google adapters have not been run against the live services.
