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

## Event data

Discovery uses real San Francisco events from Luma, captured in
`data/fixtures/luma-sf.json` (see `data/fixtures/README.md`). Partiful events are added
by pasting an event link.
