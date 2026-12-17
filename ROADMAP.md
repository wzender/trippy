# Roadmap

## Phase 1: Collaborative itinerary + AI editing (done; finishing work waiting to be deployed)
Trips (create, edit, duplicate, archive, delete), roles and invite links, daily itinerary with
timeline / list / calendar / map views, drag-and-drop, locked events, scheduling validation,
change history with undo, AI assistant with previewed and approved changes (Anthropic, OpenAI,
offline demo), English + Hebrew with RTL, light/dark, PWA, Japan demo. Hosted on Vercel + Neon.

Finished for real use (December 2026):
1. Personal sign-in with Google, replacing the shared password and traveller picker; existing
   trips stay with the owner (DEPLOY.md lists the one-time setup).
2. Anthropic and Google Maps adapters tested against fakes of their APIs, plus owner-only Test
   connection buttons in Settings that check the real services with the keys on the server.
3. Edits reach every open phone at once (Postgres LISTEN/NOTIFY + server-sent events), with
   20-second checks as the fallback.
4. Offline editing: the trip opens without a connection, edits are kept on the phone and sent
   when it returns; conflicting edits are shown, never silently overwritten.
5. Append-only change history in the database, rate limits, Content Security Policy and
   security headers.

Left for after the first real trip: browser end-to-end tests, checking Google sign-in, live
updates and offline editing on the deployed site with real phones, email sign-in for anyone
without a Google account (needs an email-sending service).

## Phase 2: Bookings and documents
Import confirmation emails and PDFs (AI extraction with review), bookings linked to itinerary
items, attachments in Supabase Storage, expenses and per-person splits, offline access to
tickets.

## Phase 3: Live interpreter
Prototype first: streaming speech-to-text, translation and Hebrew text-to-speech latency and
quality. Then conversation mode, shared guide screen, transcripts (`interpreter_*`, `translations`).

## Phase 4: Audio guides
Narration for places along the route in English and Hebrew, generated and cached
(`audio_assets`), offline playback, location triggers.

## Phase 5: Smarter exploration
Suggestions that respect constraints and locks, verified opening hours and routes with sources,
weather and crowd awareness, group preferences and voting.
