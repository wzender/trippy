# Security

## Secrets
- All API keys are server-only environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
  `GOOGLE_MAPS_API_KEY`, `GOOGLE_CLIENT_SECRET`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`,
  `SESSION_SECRET`, `TRIPPY_ACCESS_PASSWORD`). They are read only in route handlers and server
  modules and are never sent to the browser. The Test connection buttons run on the server and
  show only the outcome, never a key.
- The one browser-visible key is `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`, meant for the Maps Embed
  API. Restrict it in Google Cloud to that API and to your domain(s).
- `.env*` files are git-ignored except `.env.example`, which holds no values.

## Authentication
- **Google (real use)**: with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` set, each person signs
  in with their own Google account: OpenID Connect authorization-code flow with PKCE, `state` and
  `nonce` kept in a signed 10-minute cookie, the ID token fetched by the server straight from
  Google's token endpoint and its issuer, audience, expiry, nonce and verified email checked.
- Who gets in: someone who has signed in before; an existing account with the same verified
  address; the owner (`TRIPPY_OWNER_EMAIL`, who takes over the original owner account the first
  time); an address in `TRIPPY_ALLOWED_EMAILS`; or someone holding an unexpired, unrevoked invite
  link. Everyone else is turned away before an account is made. The demo traveller picker is off.
- Only the owner may reset the demo trip or run the Test connection checks.
- **Shared password (until Google is set up)**: everyone types `TRIPPY_ACCESS_PASSWORD` and picks
  a traveller. Anyone with it can act as any traveller; treat it like a house key. Wrong guesses
  wait one second and are limited to 10 per 15 minutes per address.
- **Locally** no password is asked. **Online without either**, sign-in is refused.
- The session is an HMAC-signed, httpOnly, SameSite=Lax cookie (Secure in production) that
  expires after 30 days. Its key is `SESSION_SECRET` if set, otherwise derived from
  `DATABASE_URL`; the sign-in mode is mixed in, so switching modes signs everyone out once.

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
- History is append-only in the database: people may add a change only as themselves, may not
  delete one, may only move its status forward (proposed → applied, rejected or superseded;
  applied → undone) and may not rewrite what it did, who made it or who decided it. Audit
  entries can only be written in the writer's own name.
- Offline edits carry an id (sent twice, saved once) and the versions they were made against;
  an edit to something someone else changed meanwhile is refused, not merged.

## Abuse limits and browser protection
- Rate limits are kept in Postgres so they hold across serverless instances: starting a Google
  sign-in (30 per 10 min per address), shared password (10 per 15 min), assistant (40 per hour
  per person, real AI only), edits (300 per 10 min), invites (30 per day), Test connection
  (6 per 10 min), live-update streams (120 per 10 min). Over the limit: HTTP 429 with Retry-After.
- Pages carry a Content Security Policy with a fresh nonce per request (`src/proxy.ts`): only this
  site's scripts, frames only from Google's map embed, no plugins, no framing by other sites.
  Every response also gets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, a strict
  referrer policy and a permissions policy (`src/lib/security/headers.ts`).

## AI safety
- Content the model reads (itinerary text, place names, notes) is treated as data; tool inputs
  are validated with zod before use, and invalid operations are returned as errors.
- The Anthropic provider handles `refusal` stop reasons and enables server-side fallback.
- The offline demo assistant is labelled simulated in the UI and in Settings.

## Known gaps
- Google sign-in, live updates across instances and offline editing are tested locally and
  against fakes; they still need checking on the deployed site.
- Inline `style` attributes are allowed by the CSP (`style-src 'unsafe-inline'`), because React
  and the drag-and-drop list set them. Scripts are not.
- Anyone in a trip receives that trip's live events (ids only, no content); nothing else.
- The OpenAI adapter has not been run against the live service.
