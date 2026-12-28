<p align="center">
  <img src="brand/assets/buddy-lockup.svg" alt="Buddy" width="260">
</p>

<p align="center"><strong>Plans with friends, minus the group chat.</strong></p>

Buddy is a social planner where everyone gets their own AI agent, their **Buddy**. Your Buddy
learns what you like, finds things you'd love to do, and checks with your friends' Buddies to
see who's interested and when everyone is free. When the agents agree, you get one simple
question: are you in? You always make the final call, and buying tickets is always up to you.

Buddy is an early-stage prototype, built for friend groups who'd rather go out than spend a
week coordinating it in a group chat.

## Where Buddy is going

Making plans today means checking a lot of places: Luma for meetups, Partiful for parties,
Ticketmaster and Resident Advisor for shows, plus a group chat to line it all up. Each app
only knows its own events, and none of them knows when your friends are free.

The goal is for Buddy to be everyone's coordination agent across every source of events.
Each person has one Buddy. It knows what they like, can see events wherever they're listed,
and handles the back-and-forth with friends' Buddies. You pick the plan, and Buddy sorts out
the rest. It shouldn't matter which site an event came from.

That shapes how Buddy is built:

- **Sources plug in.** Each event source turns its listings into the same event format
  (`NormalizedEvent` in `src/lib/events/`), so the agents don't care where an event came
  from. Luma already connects through its official MCP server. Any source with an MCP server
  or a public API can be added the same way.
- **Your Buddy works for you.** It plans from your private profile and your calendar, and it
  shares only what you approve. As more sources are added, that doesn't change.
- **People decide.** Buddies suggest and coordinate. You always say yes or no, and you always
  buy your own tickets.

## Where it stands today

- **Prototype, San Francisco only**, with a small group of test accounts (Google and Spotify
  both keep new apps limited to listed testers).
- **Event sources:** Luma (each user connects their own account), Resident Advisor, and
  Ticketmaster (needs an API key). Partiful and other sources are next.
- **Taste and time:** Spotify for the artists you listen to, Google Calendar for when you're free.

## What it does

- **Learns your taste.** A short chat during onboarding builds your profile: music, food,
  nights out, budget, dislikes. No forms.
- **Finds things to do.** Ask in chat ("something fun Friday with Ana and Leo?") and Buddy
  searches Luma events and shows by the artists you play on Spotify (Resident Advisor and
  Ticketmaster). A daily scout can also suggest one strong fit on its own.
- **Talks to your friends' Buddies.** Each friend's Buddy privately decides whether the plan
  suits them and which times work, using only their own profile and calendar.
- **Finds a time.** Buddies compare free and busy times only, never what's on anyone's calendar.
- **Puts it on the calendar.** Everyone who says yes gets a Google Calendar invite, and the
  plan shows up in Buddy's Calendar tab.

## A plan, start to finish

1. You ask your Buddy for a plan, or its daily scout finds a great match.
2. Buddy picks candidate times and sends the idea to each friend's Buddy.
3. Each friend's Buddy checks the idea against their private profile and calendar, then answers
   with interested or not, plus which times work. Nobody else sees these answers.
4. If enough people are in, Buddy proposes the best time. Each person sees a notice in chat and
   answers **Count me in**, **Not this time**, or **Another time**.
5. Buddy adds the event to the organizer's Google Calendar and invites everyone who said yes. If
   it doesn't work out, the plan ends quietly and never says who couldn't make it.

## Screens

| Screen | What you do there |
|---|---|
| `/` | Landing page: what Buddy is, how it works, sign in with Google |
| `/onboarding` | Chat with Buddy about your taste, then review and approve your Friend Card |
| `/chat` | Ask Buddy for ideas and plans; answer plan invites |
| `/calendar` | Your Google Calendar, Buddy plans, and suggested shows in one view |
| `/friends` | Add friends by Google email, accept requests, see their Friend Cards |
| `/profile` | Your Friend Card and Sources (Google Calendar, Spotify, Luma) |

## Privacy by design

- **Full Profile (private):** your detailed taste (music, food, travel, budget, dislikes).
  Only your own agent can read it.
- **Friend Card (shared):** a short summary generated from your profile and approved by
  you. Connected friends' agents see only this, so they only ask you about things you like.
- **Two-stage invite filter:** the sender's agent checks the friend's card, then the
  friend's agent screens the invite privately against their own Full Profile before asking.
- **Scheduling:** agents exchange Google Calendar free/busy blocks only, never event details.

## Design

Buddy's look and voice live in [`brand/`](brand/README.md): a cream and coral theme, the Buddy
mascot, Figtree and Fraunces type, and writing rules. Start with
[`brand/GUIDELINES.md`](brand/GUIDELINES.md) and [`brand/VOICE.md`](brand/VOICE.md).

## Stack

Next.js 16 (App Router) · TypeScript · Drizzle ORM · Postgres (Supabase, on Cloud Run) / PGlite (local, tests)
· Google OAuth + Calendar · Claude API · Vitest · CircleCI · CodeRabbit · Intercom (chat add-on)

## Run locally

```bash
cp .env.example .env.local   # fill in Google OAuth client, SESSION_PASSWORD, ANTHROPIC_API_KEY
npm install
npm run dev                  # starts the local database, applies migrations, then http://localhost:3000
```

No database server is needed locally. `npm run dev` starts `pglite-server`, which owns the
embedded PGlite database in `.pglite/` and gives `next dev` a normal `DATABASE_URL`. Don't open
`.pglite/` from a second process while it runs: PGlite allows only one owner, and `next dev`
renders on several threads, which is why it goes through the server.

## Scripts

| Command | What it does |
|---|---|
| `npm test` | Vitest suite (runs against in-memory PGlite) |
| `npm run typecheck` | Generates Next route types, then `tsc --noEmit` |
| `npm run db:generate` | Create a migration after editing `src/lib/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to the development or local database (runs automatically before `dev`, never on production start) |
| `npm run coverage [city]` | Which interest categories Buddy can find things for, by Source. With `DATABASE_URL` set, also the share of users' interests covered (read-only) |

## Deploy on Cloud Run

Production runs on Google Cloud Run (project `buddyai-516820`, service `buddy`, region
`us-west1`) with a Supabase Free Postgres database. The public URL is
**https://buddy-303987941016.us-west1.run.app**. Share only this one: Cloud Run also answers on a
hashed `*.a.run.app` URL, where Google sign-in fails because `APP_URL` is the URL above.

### Deploying

```bash
npm run deploy
```

`scripts/deploy.sh` builds the image with Cloud Build (`cloudbuild.yaml`, `Dockerfile`), applies
database migrations to Supabase, then releases the new image and sends it all traffic. Only the
image changes; env vars, secrets and service settings stay as they are. It refuses to run with
uncommitted changes, or unless the gcloud configuration `buddy` points at `buddyai-516820`.

Migrations run on every deploy (they are idempotent and take an advisory lock), before the
release. Keep them **additive**: add tables and columns, don't drop or rename them in the same
release, so the running version keeps working while a deploy is in progress and after a rollback.

### Rollback

```bash
CLOUDSDK_ACTIVE_CONFIG_NAME=buddy gcloud run revisions list --service buddy --region us-west1
CLOUDSDK_ACTIVE_CONFIG_NAME=buddy gcloud run services update-traffic buddy --region us-west1 --to-revisions REVISION=100
```

The next `npm run deploy` moves traffic back to the newest revision.

### Logs

Cloud Console → Cloud Run → buddy → Logs, or
`CLOUDSDK_ACTIVE_CONFIG_NAME=buddy gcloud run services logs read buddy --region us-west1`.
App log lines are tagged by area (`[auth]`, `[onboarding]`, `[luma]`, `[agents] tick`) and carry
the Buddy user ID, plus the Anthropic `request_id` when a Claude call fails. Tokens and OAuth codes
are never logged.

### One-time setup (already done; for a new project)

1. `gcloud config configurations create buddy`, then set `account`, `project` and `run/region`.
2. Enable the Cloud Run, Cloud Build, Artifact Registry, Secret Manager and Cloud Scheduler APIs.
3. Supabase: create a project with the Data API turned off. Use the **session pooler**
   connection string (port 5432). The transaction pooler breaks the migration lock, and the
   direct host is IPv6-only. Save Supabase's CA certificate as `certs/supabase-ca.crt`.
4. Secret Manager: `database-url` (the pooler URI plus
   `?sslmode=verify-full&sslrootcert=certs/supabase-ca.crt`), `session-password`,
   `anthropic-api-key`, `google-client-secret`, `spotify-client-secret`, `SPOTIFY_CLIENT_ID`,
   `SEATGEEK_CLIENT_ID`, `DEEPGRAM_API_KEY`, and `JAMBASE_API_KEY` (optional). The service account `buddy-run` has
   `roles/secretmanager.secretAccessor`. Each secret is mapped to the env var of the same meaning
   with `gcloud run services update buddy --update-secrets NAME=secret:latest`. A new secret
   version only takes effect on the next revision (any deploy or update).
5. Artifact Registry repository `buddy` in `us-west1`, with a cleanup policy that keeps the 2
   newest images. The Cloud Build source bucket deletes uploads after 7 days.
6. The service runs with `--max-instances 1 --timeout 900 --memory 1Gi` and request-based billing.
   Plain env vars: `APP_URL`, `DATABASE_POOL_MAX=5`, `SOURCES_V2=1`, `GOOGLE_ENABLE_GMAIL_SEND`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_MAPS_API_KEY`, `CRON_SECRET`, and `TICKETMASTER_API_KEY` once there
   is one. On Cloud Run, the app refuses to start without `DATABASE_URL` or `APP_URL`.
7. Cloud Scheduler job `buddy-tick`: every 5 minutes, `POST $APP_URL/api/agents/tick` with header
   `x-cron-secret: $CRON_SECRET`. Don't `describe` the job without a `--format` that leaves out
   headers, because the output would print the secret.
8. OAuth redirect URIs: `${APP_URL}/api/auth/google/callback` (Google; also add the host as an
   authorized domain) and `${APP_URL}/api/auth/spotify/callback` (Spotify).

### Database is missing a table

`npm run db:migrate` checks that the database has every table and column in
`src/lib/db/schema.ts`, and fails when one is missing. Its migrations are then already recorded
as applied, so running them again does nothing. Find the file in `drizzle/` that adds each missing
table or column, run those statements in Supabase's SQL editor, then run the migration again until
it ends with `migrations applied, schema matches`.

## Event data

Events come in live through the app; nothing is pre-loaded. `data/fixtures/` is used only by
tests.

All connections (Google, Spotify, Luma) live in **Profile → Sources**; `/music` and
`/luma` redirect there.

### Sources and `find_listings` (`SOURCES_V2`)

Every outside service is a **Source** in `src/lib/sources/registry.ts`, with a role (discovery,
taste or calendar) and the interest categories it covers. With the secret `SOURCES_V2=1`, Buddy's
separate Luma and music tools give way to one `find_listings` tool that searches every Source
covering the request, each with its own timeout, so one failing Source never sinks the rest.
Without it, chat runs exactly as before.

- **Turn on:** add the Secret `SOURCES_V2` = `1`, then Republish. No migration, no chat reset:
  old chats that used the earlier tool names keep working.
- **Roll back:** delete the Secret, then Republish.
- **New Sources** get an adapter in `src/lib/sources/adapters.ts`; the tool list never changes.

**Feed Sources** (`src/lib/sources/feeds/`) are pulled into the events table at most every 12–24
hours, the first time someone searches after that window, and then searched there:

| Source | Covers | How |
|---|---|---|
| SeatGeek | sports, concerts, theater, comedy (Bay Area) | API; needs the Secret `SEATGEEK_CLIENT_ID` (off without it) |
| JamBase | concerts on DICE, See Tickets, Tixr, AXS, Ticketmaster and others (Bay Area) | API; needs the Secret `JAMBASE_API_KEY` (off without it) |
| Alamo Drafthouse New Mission | movies | the undocumented schedule JSON its own site loads (terms unread; like RA, ask before a real launch) |
| Fort Mason Center, SF Botanical Garden, JCCSF, SFFILM | arts, food, gardens, talks, film | The Events Calendar's public API |
| UCSF, Stanford | public talks and campus arts | Localist's public API |

Checked on 2026-12-06: each site's robots.txt allows Buddy's user agent on the exact endpoint
(SeatGeek is a keyed API Buddy signed up for instead). Buddy always identifies itself (`BuddyBot/0.1`) and never works around a site that blocks it.
Fetches are https only, time out, and are size-capped. Rows are never deleted, because plans point
at them. These Sources only answer chat searches; Buddy's suggestions to friends don't use them.
SeatGeek's 45 days are pulled in three date slices of up to 500 events each, so a busy week can't
push later weeks out. In chat, a search by the user's Spotify artists also matches SeatGeek's
and JamBase's concert lineups; the Calendar suggestions and the scout still use RA and Ticketmaster only.

In chat it's one search: Buddy talks about the events, every event it recommends has a card with its
link, and it names a Source only when asked.

**JamBase** (`feeds/jambase.ts`) brings in DICE, whose own API is for promoters only.

- **Cost:** the free Developer plan has 1,000 calls a month and then bills 5¢ a call without
  stopping. Buddy makes one pull a day (about 5 calls). It makes at most 3 pulls of 8 pages in any 24
  hours even if they fail, writes each down before starting, and pulls only when JamBase's free
  `/quota` call shows at least 50 calls left. The trial key is for local evaluation, and a commercial
  launch needs a paid plan.
- **Its terms:** links are kept exactly as sent, and "Concert data by JamBase" is shown once, small,
  on pages with its data and in Google Calendar events for its shows.
- **Cancelled or removed shows** are tagged `unavailable`: hidden from searches and new plans, and
  marked "No longer listed" on old cards.
- **Off switch:** remove the Secret from the service.
- **Leaving JamBase:** its terms require deleting its data within 30 days. After removing the key:

  ```sql
  DELETE FROM events e WHERE source = 'jambase'
    AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.event_id = e.id)
    AND NOT EXISTS (SELECT 1 FROM invitations i WHERE i.event_id = e.id);
  UPDATE events SET title = 'Past event', url = 'https://www.jambase.com', venue = NULL,
    cover_url = NULL, tags = '["unavailable"]', lineup = '[]' WHERE source = 'jambase';
  ```

  Event titles also remain in saved chats and plans.

**Places** (`src/lib/places/`): restaurants, bars, cafes, parks and other spots with no date come
from Google Maps through `find_places`, using Google's Maps Experience agent tools (Google's
approved way to ground an AI model in Maps data). It's on when `SOURCES_V2=1` and the Secret
`GOOGLE_MAPS_API_KEY` is set.

- **Free key:** a Maps Demo Key (https://developers.google.com/maps/demo-key, personal Google
  account) needs no billing account. Past its daily limit Google pauses calls until the next day
  and never charges. Buddy stops first: 80 searches a day for everyone (the Secret
  `GOOGLE_PLACES_DAILY_CAP` changes it) and 25 per person. When the limit is hit, Buddy says places
  are resting until tomorrow.
- **Google's terms, as built:**
  - Every reply that uses places is followed by a "Sources · Google Maps" row: each place's title
    as Google gives it, linked to its Maps page, plus directions.
  - Before a chat round is saved, each Google result is cut down to place id, title and link.
    Ratings, hours, addresses and coordinates are never stored; Buddy's own reply stays in the
    chat, which the terms allow.
  - Nothing from Google goes into the events table.
- **Before a real launch:** move to a billed key with a quota cap, and confirm Anthropic's API
  data retention meets Google's rule for the model (ask about zero data retention).

### Calendar (`/calendar`)

A month grid plus the selected day's agenda, built per request from:
- the user's own **Google Calendar** (primary calendar, `events.list` under the existing
  `calendar.events` scope). Fetched live for display only: never stored, never given to an
  agent, which still sees free/busy only. Luma RSVPs show up here through Luma's calendar
  invite and get a Luma badge, but only when the Luma account's email is the Google account
  the user signs in to Buddy with (Luma sends the invite to that email).
- **Buddy plans**: scheduled invitations with the time the agents agreed on.
- **Suggested shows** by the user's Spotify artists in the next 45 days (dashed;
  `?suggested=0` hides them).

Code: `src/lib/calendar/` (`merge.ts` is pure and unit-tested).

### Luma

Each user clicks **Connect Luma** in Profile and signs in to Luma. Buddy searches Luma when
you ask it to in Chat: `searchLumaEvents` calls only Luma's read-only `search_events` tool on
the official MCP server (`https://mcp.luma.com`, `src/lib/luma/mcp.ts`). Luma's write tools
are never called.

- Luma has no client registration. Buddy's `client_id` is the URL
  `${APP_URL}/oauth/luma-client.json`, a JSON document Luma fetches during sign-in, so
  connecting only works on the public HTTPS deploy. No secrets are needed.
- Public client with PKCE (S256); tokens are stored per user in `luma_connections` and
  refreshed automatically.

### Shows by your Spotify artists

Connect Spotify in Profile (read-only: top and followed artists) and Buddy matches them
against upcoming shows, shown as suggestions on the Calendar. Shows are pulled per city, but
the `events` cache isn't split by city yet, so with more than one city in use a user could be
suggested a show elsewhere. The prototype covers San Francisco only.

- **Resident Advisor** (electronic and club music): no official API. Buddy reads the
  `ra.co/graphql` endpoint that RA's own site uses, identifying itself as `BuddyBot`, at most
  once per city per day, and stops if RA refuses it. RA's terms forbid automated access
  without written permission; this is accepted for the prototype only. **Ask RA for
  permission or a partner feed before any real launch.**
- **Ticketmaster** Discovery API (official, free key) for everything else.

Matching is exact on normalized artist names, so Buddy never pitches the wrong artist.

Setup:
1. Create an app at developer.spotify.com with the Web API. Add
   `${APP_URL}/api/auth/spotify/callback` as a redirect URI. Spotify rejects `localhost`, so
   use the deployed HTTPS URL.
2. Under **Users Management**, add each test account's Spotify email (Development Mode allows
   5 users, and the app owner needs Spotify Premium).
3. Add Secrets `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, and optionally `TICKETMASTER_API_KEY` and `SEATGEEK_CLIENT_ID`.
