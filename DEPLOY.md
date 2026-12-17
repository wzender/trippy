# Putting trippy. online (free)

trippy. is a Next.js app. Online it needs two things:

1. **A host** that runs the app: **Vercel** (recommended) or Netlify.
2. **A Postgres database** that keeps the trips: **Neon**, free, created from inside Vercel.

Why a separate database: on a serverless host every request may run on a different, short-lived
machine with a temporary disk. The built-in local database (PGlite) would forget changes and
each machine would see a different copy, so on a host the app refuses to start without
`DATABASE_URL` instead of silently losing edits.

## What you get online

| Works | Notes |
| --- | --- |
| Trips, itinerary views, drag and drop, locked events, conflict checks, history and undo | Same as locally, stored in Neon |
| Assistant | The offline demo assistant (simulated). A real model needs `ANTHROPIC_API_KEY`, which is paid per use |
| Live updates between phones | Open pages re-check every 20 seconds and whenever the app comes back into view (not instant) |
| Install as an app (PWA) | Works over the site's https address |
| Sign-in | One shared **family password**, then pick a traveller. Not personal accounts yet |

## Protecting it: the family password

The site address is public, and there are no personal accounts yet. So a hosted copy only lets
people in after they type the password in `TRIPPY_ACCESS_PASSWORD`. Without that variable,
sign-in is switched off completely. Anyone who has the password can pick any traveller,
including the owner, so share it only with the family. Use a long password; changing it signs
everyone out.

## Option A: Vercel + Neon (recommended)

Vercel's free Hobby plan is for personal, non-commercial use, which fits a family app. If a free
limit is ever reached, Vercel pauses the feature for the rest of the month; it does not charge.
Don't add a payment method and nothing can be billed.

1. **Create a Vercel account** at vercel.com, choosing **Continue with GitHub** and the
   **Hobby** plan, using the GitHub account that owns `wzender/trippy`.
2. **Import the project:** *Add New… → Project*, pick `wzender/trippy` (allow Vercel's GitHub
   app to see that repository if it asks). Vercel detects Next.js; leave the build settings as
   they are.
3. Before pressing Deploy, open **Environment Variables** and add:
   - `TRIPPY_ACCESS_PASSWORD` = a long password for the family
4. Press **Deploy**. The first deploy builds fine, but signing in will say no database is
   configured. That is expected; the next steps add it.
5. **Create the database:** in the project, open **Storage → Create Database → Neon**.
   Choose the **Free** plan and the region **Europe Central (Frankfurt)**
   (the app runs in Vercel's Frankfurt region, set in `vercel.json`). Connect it to the trippy
   project for all environments. This adds `DATABASE_URL` and related variables by itself.
6. **Redeploy:** *Deployments → … on the latest → Redeploy*.
7. Open the site address Vercel shows (like `trippy-xxxx.vercel.app`), enter the family
   password, pick a traveller. The first request creates the tables and the Japan demo trip.

From then on every push to `main` on GitHub deploys automatically.

## Option B: Netlify + Neon

Netlify also works with no code changes, but its free plan has 300 credits a month and each
production deploy uses 15 of them, so about 20 deploys a month use the whole allowance; when
credits run out the site is paused until the next month (no charge).

1. Create a free database at neon.tech (Free plan, region Frankfurt) and copy its **pooled**
   connection string (the host contains `-pooler`).
2. Create a Netlify account, *Add new project → Import an existing project → GitHub →
   wzender/trippy*. Keep the detected Next.js settings.
3. Add environment variables `DATABASE_URL` (the Neon string) and `TRIPPY_ACCESS_PASSWORD`,
   then deploy.

## Environment variables on a host

| Variable | Needed | What it does |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres connection string. Set by Vercel's Neon integration. `SUPABASE_DB_URL`, `POSTGRES_URL` and `NETLIFY_DATABASE_URL` also work |
| `TRIPPY_ACCESS_PASSWORD` | Yes | The family password. Without it sign-in is off |
| `LOCAL_AUTH_SECRET` | No | Key for signing the sign-in cookie. Defaults to a key derived from `DATABASE_URL` and the password |
| `ANTHROPIC_API_KEY` | No | Real AI assistant instead of the simulated one. Paid per use |
| `GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` | No | Place search, routes and the embedded map |

## How the database is set up

On the first request the app applies the SQL in `supabase/` itself, under a Postgres advisory
lock so two machines starting together don't collide, then seeds the demo travellers and the
Japan trip. On a plain Postgres such as Neon it first creates the small `auth` stub used locally
(`supabase/local/00_auth_stub.sql`); on Supabase, which has the real `auth` schema, it skips it.
The same row-level security applies as locally. This path is tested against a real Postgres 16
server with a non-superuser owner, like Neon's (`tests/postgres.test.ts`).

## Known limits of a hosted copy

- One shared password, not personal accounts (Supabase Auth is the planned replacement).
- Updates between phones arrive within about 20 seconds, not instantly.
- Neon's free database sleeps when unused; the first request after a quiet spell can take a
  second or two longer.
- "Reset the demo trip" in Settings is available to anyone signed in.
