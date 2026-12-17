# trippy.

**Plan together. Explore smarter.**

trippy. is an AI-first, collaborative travel planning app (installable PWA). This repository holds
**Phase 1**: trips, a shared daily itinerary with locked events, drag-and-drop editing, map views,
change history with undo, and an AI assistant that proposes itinerary changes you approve before
anything changes. The demo trip is a port day in Omaezaki, Japan (April 12, 2027).

## Run it locally

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000, pick a demo traveller (owner, editor or viewer) and open
**Japan Cruise — April 2027**.

No accounts or keys are needed. Without configuration the app uses:

| Piece | Local default | Real service (when configured) |
| --- | --- | --- |
| Database | PGlite: real Postgres in-process, files in `.data/pglite`, same migrations and row-level security as Supabase | Any hosted Postgres via `DATABASE_URL` (Neon tested against a real Postgres 16; Supabase written, untested) |
| Sign-in | Local demo sign-in (pick a traveller). Not real authentication | Online: shared family password (`TRIPPY_ACCESS_PASSWORD`), then pick a traveller. Supabase Auth later |
| AI assistant | **Offline demo assistant**: a rule-based stand-in, clearly labelled "simulated" in the app | Anthropic (`ANTHROPIC_API_KEY`) or OpenAI (`OPENAI_API_KEY` + `OPENAI_MODEL`); written, not yet tested live |
| Maps | Schematic map from stored coordinates plus "Open in Google Maps" links; straight-line distances only | Google Places + Routes (`GOOGLE_MAPS_API_KEY`), Maps Embed (`NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`); written, not yet tested live |
| Live sync | In-process event bus + Server-Sent Events (one server process) | Online: pages re-check every 20 s and on return to the app. Supabase Realtime later |

Settings → Services in the app shows what is really connected.

To try a real AI model, copy `.env.example` to `.env.local`, set `ANTHROPIC_API_KEY` (or the OpenAI pair) and restart.

## Put it online (free)

See [DEPLOY.md](DEPLOY.md): Vercel's free Hobby plan plus a free Neon Postgres database, protected
by a family password. Netlify works too.

## Commands

```bash
npm run dev        # development server
npm run build      # production build
npm start          # run the production build
npm test           # unit, database-security and render tests (vitest)
# Same tests against a real Postgres server (throwaway databases):
# TRIPPY_TEST_BACKEND=postgres TEST_DATABASE_URL=postgres://user:pw@host:5432/postgres npm test
npm run typecheck  # TypeScript
npm run lint       # ESLint
npm run check      # all three
```

Reset the demo trip from Settings, or delete `.data/` to start from scratch.

## Try these in the assistant

- "Move lunch 30 minutes later" → a proposal with an overlap warning; approve, then undo from History.
- "Move Marine Park to 14:45" → refused: it would miss the 15:00 return-to-port deadline.
- "Move cruise departure to 17:00" → refused: the departure is locked.
- "Add coffee break at 14:20 for 15 minutes", "Check the day for problems", "Summarize the day".

## Documentation

- [DEPLOY.md](DEPLOY.md): putting it online for free
- [ARCHITECTURE.md](ARCHITECTURE.md): how the app is built and why
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md): tables, security policies and triggers
- [SECURITY.md](SECURITY.md): secrets, permissions, AI safety and known gaps
- [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md): what works, what is simulated, what is untested
- [ROADMAP.md](ROADMAP.md): phases 1–5
- [CLAUDE.md](CLAUDE.md): conventions for AI coding agents working in this repo
