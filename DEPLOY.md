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
| Sign-in | Each person with their own Google account, once you set it up (below). Until then, one shared family password |
| Assistant | Claude when `ANTHROPIC_API_KEY` is set (paid per use), otherwise the offline demo assistant (simulated) |
| Live updates between phones | Instant while a trip is open and in use; pages that sit untouched for 10 minutes switch to checking every 20 seconds |
| Offline | A trip opened once on a phone opens again without a connection; edits made offline are saved when the phone is back online |
| Install as an app (PWA) | Works over the site's https address |

## Turning on personal sign-in with Google

You do this once, in Google Cloud and Vercel. It is free: signing in with Google needs no billing
account. You need the site's address, for example `https://trippy-xxxx.vercel.app`.

1. Go to console.cloud.google.com, signed in with your own Google account, and create a project
   named `trippy`.
2. Open **Google Auth Platform** (search for "OAuth consent screen" if you don't see it) and set it
   up: app name `trippy.`, your email as the support and contact address, audience **External**.
3. Under **Audience**, either add the Google address of each family member as a test user, or
   press **Publish app**. trippy. asks only for name and email address, which Google lets an app
   use without a review.
4. Under **Clients**, create a client of type **Web application**. Add this exact
   **Authorised redirect URI**: `https://<your site>/api/auth/google/callback`. Google shows a
   client ID and a client secret.
5. In Vercel: *Project → Settings → Environment Variables*, add for Production:
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from step 4
   - `TRIPPY_OWNER_EMAIL` = the Google address you'll sign in with. The first time you sign in,
     you take over the original owner account, so every existing trip stays yours
   - `TRIPPY_APP_URL` = `https://<your site>` (the address in step 4)
   - `SESSION_SECRET` = a long random string (40 or more characters)
   - optional `TRIPPY_ALLOWED_EMAILS` = addresses that may sign in without an invite link,
     separated by commas
6. Redeploy (*Deployments → … → Redeploy*). Everyone is signed out once.
7. Sign in yourself first. Then, on each trip's **People** page, make an invite link for each
   family member and send it to them. They open it, choose Google, and join the trip with the
   role you picked. Anyone who isn't the owner, on the allowed list or holding a valid invite
   link is turned away.

Once Google sign-in works, `TRIPPY_ACCESS_PASSWORD` is no longer used and can be deleted. The demo
travellers "Family" and "Guest" stay in old trips' history but nobody can sign in as them.

## Checking the assistant and maps

Signed in as the owner, open **Settings**. Next to the assistant and the maps service, **Test
connection** sends one small real request with the keys on the server (a short message to
Claude with all the assistant's tools; a place search and a drive time near Omaezaki) and shows
the answer or Google's or Anthropic's own error. Keys are never shown or sent to the browser.
Each test costs a fraction of a cent.

## Live updates and the free allowances

Edits reach other phones through Postgres notifications on Neon's direct connection
(`DATABASE_URL_UNPOOLED`, which Vercel's Neon integration sets). Each open trip page keeps one
connection to Vercel open, reconnecting every four and a half minutes.

On the Hobby plan Vercel counts memory time while such connections are open (360 GB-hours a
month, about 180 hours of a server running), and Neon stays awake while anyone has a trip open
(100 compute-hours a month on the free plan at its smallest size). To stay well inside both,
pages close the connection when the app is in the background or untouched for 10 minutes, and
then check every 20 seconds instead. You can watch use under *Vercel → Usage* and in Neon's
dashboard. If it ever gets close, set `TRIPPY_REALTIME=poll` and redeploy: updates then arrive
within 20 seconds, as before. If a free allowance runs out, Vercel pauses rather than charges.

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
   - `TRIPPY_ACCESS_PASSWORD` = a long password for the family (used only until Google sign-in
     is set up, see above)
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
| `DATABASE_URL_UNPOOLED` | For instant updates | Direct (unpooled) connection for live updates. Set by Vercel's Neon integration; on Neon it is otherwise worked out from `DATABASE_URL` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For personal sign-in | From the Google Cloud web client. With both set, everyone signs in with Google |
| `TRIPPY_OWNER_EMAIL` | With Google | The owner's Google address; takes over the original owner account and may reset the demo and run connection tests |
| `TRIPPY_ALLOWED_EMAILS` | No | Addresses that may sign in without an invite link |
| `TRIPPY_APP_URL` | Recommended with Google | The site's address, used for Google's redirect |
| `SESSION_SECRET` | Recommended | Key for signing the sign-in cookies (16+ characters). Defaults to one derived from `DATABASE_URL` |
| `TRIPPY_ACCESS_PASSWORD` | Until Google is set up | The shared family password. Without it or Google, sign-in is off |
| `TRIPPY_REALTIME` | No | `poll` turns off instant updates (pages check every 20 seconds) |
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

- Signing in needs a Google account. Email sign-in for anyone without one would need an
  email-sending service and isn't built.
- Neon's free database sleeps when unused; the first request after a quiet spell can take a
  second or two longer.
- Preview deployments (other branches) use the same database. Google sign-in works only on the
  address registered in step 4.
