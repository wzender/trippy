# Roadmap

## Phase 1: Collaborative itinerary + AI editing (this repo, local MVP done)
Done locally: trips (create, edit, duplicate, archive, delete), roles and invite links, daily
itinerary with timeline / list / calendar / map views, drag-and-drop, locked events, scheduling
validation, change history with undo, AI assistant with previewed and approved changes
(Anthropic, OpenAI, offline demo), English + Hebrew with RTL, light/dark, PWA shell, Japan demo.

Still to finish Phase 1 for real users:
1. Supabase project: point `DATABASE_URL` at it (migrations apply automatically), verify RLS there.
2. Supabase Auth sign-in (email magic link and/or Google) replacing the local demo sign-in.
3. Supabase Realtime instead of the in-process bus (needed for more than one server).
4. Live tests of the Anthropic/OpenAI and Google Maps adapters with real keys.
5. GitHub repo (done) + free hosting on Vercel with Neon (code ready, see DEPLOY.md; accounts are the owner's step).
6. Offline editing queue (today the PWA only caches the app shell and last-seen pages).
7. Tighten `change_sets` policies (see SECURITY.md), rate limits, CSP headers.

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
