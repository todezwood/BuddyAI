# Buddy

Your social agent. It learns what you like, finds events you'd love, checks with your
friends' agents, finds a time that works for everyone, and puts it on the calendar.
You always make the final call on buying tickets.

## How it works

- **Full Profile (private):** your detailed taste (music, food, travel, budget, dislikes).
  Only your own agent can read it.
- **Friend Card (shared):** a short summary generated from your profile and approved by
  you. Connected friends' agents see only this, so they only ask you about things you like.
- **Two-stage invite filter:** the sender's agent checks the friend's card, then the
  friend's agent screens the invite privately against their own Full Profile before asking.
- **Scheduling:** agents exchange Google Calendar free/busy blocks only, never event details.

## Stack

Next.js 16 (App Router) · TypeScript · Drizzle ORM · Postgres (Replit) / PGlite (local, tests)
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
| `npm run db:migrate` | Apply migrations (runs automatically before `dev` and `start`) |

## Deploy on Replit

1. Import this GitHub repo into Replit.
2. Add a PostgreSQL database (sets `DATABASE_URL`).
3. Add Secrets: `APP_URL` (the deployment URL), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `SESSION_PASSWORD`, `ANTHROPIC_API_KEY`.
4. Add `${APP_URL}/api/auth/google/callback` as a redirect URI on the Google OAuth client.
5. Deploy. `.replit` builds with `npm run build` and starts with `npm run start`.

### Updating the live app

Replit keeps a separate **Production Database** and, when you publish, copies the
**Development Database**'s schema onto it. A new migration therefore has to be applied to the
development database *before* publishing, or production ends up without the new tables (the
app then fails with `relation "..." does not exist`). Every update:

1. In the Replit Shell: `npm run update`. It pulls `main` from GitHub and runs `npm run db:migrate`
   only when the update changes files under `drizzle/`; otherwise it says it skipped migrating.
2. Click **Republish**.

If the app ever reports a missing table anyway (for example after a migration was pulled some
other way), run `npm run db:migrate` once by hand, then Republish.

Logs: in Replit, **Tools → Publishing → Logs**. App log lines are tagged by area (`[auth]`,
`[onboarding]`, `[luma]`) and carry the Buddy user ID, plus the Anthropic `request_id` when a
Claude call fails. Tokens and OAuth codes are never logged.

## Event data

Events come in live through the app; nothing is pre-loaded. `data/fixtures/` is used only by
tests.

All connections (Google, Spotify, Luma) live in **Profile → Connected apps**; `/music` and
`/luma` redirect there.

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

Each user clicks **Connect Luma** in Profile and signs in to Luma. Connecting only lists the
tools Luma offers (logged as `[luma] connected tools=…`); nothing in the app searches Luma
yet. Chat with Buddy will call `searchLumaEvents`, which uses only Luma's read-only
`search_events` tool on the official MCP server (`https://mcp.luma.com`,
`src/lib/luma/mcp.ts`). Luma's write tools are never called.

- Luma has no client registration. Buddy's `client_id` is the URL
  `${APP_URL}/oauth/luma-client.json`, a JSON document Luma fetches during sign-in, so
  connecting only works on the public HTTPS deploy. No secrets are needed.
- Public client with PKCE (S256); tokens are stored per user in `luma_connections` and
  refreshed automatically.

### Shows by your Spotify artists

Connect Spotify in Profile (read-only: top and followed artists) and Buddy matches them
against upcoming shows, shown as suggestions on the Calendar. Shows are pulled per city, but
the `events` cache isn't split by city yet, so with more than one city in use a user could be
suggested a show elsewhere. The demo uses San Francisco only.

- **Resident Advisor** (electronic and club music): no official API. Buddy reads the
  `ra.co/graphql` endpoint that RA's own site uses, identifying itself as `BuddyBot`, at most
  once per city per day, and stops if RA refuses it. RA's terms forbid automated access
  without written permission; this is accepted for the hackathon demo only. **Ask RA for
  permission or a partner feed before any real launch.**
- **Ticketmaster** Discovery API (official, free key) for everything else.

Matching is exact on normalized artist names, so Buddy never pitches the wrong artist.

Setup:
1. Create an app at developer.spotify.com with the Web API. Add
   `${APP_URL}/api/auth/spotify/callback` as a redirect URI. Spotify rejects `localhost`, so
   use the Replit HTTPS URL.
2. Under **Users Management**, add each demo account's Spotify email (Development Mode allows
   5 users, and the app owner needs Spotify Premium).
3. Add Secrets `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, and optionally `TICKETMASTER_API_KEY`.
