import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { EventCard } from "@/lib/chat/types";
import type { EventSource, FeedSourceId, MusicEvent, NormalizedEvent } from "./types";

type FetchSource = "resident_advisor" | "ticketmaster" | FeedSourceId;

export async function upsertMusicEvents(db: Db, events: MusicEvent[]) {
  await upsertEvents(db, events);
}

// Events found by any source (music feeds, the chat agent's Luma searches), keyed by
// externalId so pitches and invitations can refer to them.
export async function upsertEvents(db: Db, events: (NormalizedEvent & { lineup?: string[] })[]) {
  if (!events.length) return;
  const rows = events.map((e) => ({
    source: e.source,
    externalId: e.externalId,
    title: e.title,
    url: e.url,
    startAt: new Date(e.startAt),
    endAt: e.endAt ? new Date(e.endAt) : null,
    timezone: e.timezone,
    venue: e.venue,
    neighborhood: e.neighborhood,
    priceCents: e.priceCents,
    coverUrl: e.coverUrl,
    tags: e.tags,
    lineup: e.lineup ?? [],
    soldOut: e.soldOut,
  }));
  // Chunk to keep each statement's parameter count reasonable.
  for (let i = 0; i < rows.length; i += 200) {
    await db
      .insert(schema.events)
      .values(rows.slice(i, i + 200))
      .onConflictDoUpdate({
        target: schema.events.externalId,
        set: {
          title: sql`excluded.title`,
          url: sql`excluded.url`,
          startAt: sql`excluded.start_at`,
          endAt: sql`excluded.end_at`,
          venue: sql`excluded.venue`,
          priceCents: sql`excluded.price_cents`,
          coverUrl: sql`excluded.cover_url`,
          tags: sql`excluded.tags`,
          lineup: sql`excluded.lineup`,
          soldOut: sql`excluded.sold_out`,
        },
      });
  }
}

// Display data for events the agent chose to show, in the order asked for. Unknown ids are skipped.
export async function getEventCards(db: Db, externalIds: string[]): Promise<EventCard[]> {
  if (!externalIds.length) return [];
  const rows = await db.select().from(schema.events).where(inArray(schema.events.externalId, externalIds));
  const byId = new Map(rows.map((r) => [r.externalId, r]));
  return externalIds.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    return [
      {
        id: r.externalId,
        source: r.source,
        title: r.title,
        url: r.url,
        startAt: r.startAt.toISOString(),
        timezone: r.timezone,
        venue: r.venue,
        neighborhood: r.neighborhood,
        priceCents: r.priceCents,
        soldOut: r.soldOut,
        coverUrl: r.coverUrl,
      },
    ];
  });
}

export async function getUpcomingMusicEvents(db: Db, from: Date, to: Date): Promise<MusicEvent[]> {
  const rows = await db
    .select()
    .from(schema.events)
    .where(
      and(
        inArray(schema.events.source, ["resident_advisor", "ticketmaster"]),
        gte(schema.events.startAt, from),
        lte(schema.events.startAt, to),
      ),
    );
  return rows.map((r) => ({
    source: r.source,
    externalId: r.externalId,
    title: r.title,
    url: r.url,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt?.toISOString() ?? null,
    timezone: r.timezone,
    venue: r.venue,
    neighborhood: r.neighborhood,
    priceCents: r.priceCents,
    soldOut: r.soldOut,
    coverUrl: r.coverUrl,
    tags: r.tags,
    lineup: r.lineup,
  }));
}

// Upcoming events from the given Sources, soonest first. Each query names its Sources: the table
// holds every Source's rows with no city column, so nothing may read it by date alone.
export async function getUpcomingEvents(db: Db, sources: EventSource[], from: Date, to: Date, limit = 500) {
  if (!sources.length) return [];
  const rows = await db
    .select()
    .from(schema.events)
    .where(and(inArray(schema.events.source, sources), gte(schema.events.startAt, from), lte(schema.events.startAt, to)))
    .orderBy(schema.events.startAt)
    .limit(limit);
  return rows.map((r) => ({
    source: r.source,
    externalId: r.externalId,
    title: r.title,
    url: r.url,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt?.toISOString() ?? null,
    timezone: r.timezone,
    venue: r.venue,
    neighborhood: r.neighborhood,
    priceCents: r.priceCents,
    soldOut: r.soldOut,
    coverUrl: r.coverUrl,
    tags: r.tags,
    lineup: r.lineup,
  }));
}

export async function recordSourceFetch(
  db: Db,
  fetch: {
    source: FetchSource;
    city: string;
    status: "ok" | "blocked" | "error";
    fetchedAt: Date;
    eventCount?: number;
    detail?: string;
  },
) {
  await db.insert(schema.sourceFetches).values({ eventCount: 0, ...fetch });
}

export async function lastSourceFetch(db: Db, source: FetchSource, city: string) {
  const [row] = await db
    .select()
    .from(schema.sourceFetches)
    .where(and(eq(schema.sourceFetches.source, source), eq(schema.sourceFetches.city, city)))
    .orderBy(desc(schema.sourceFetches.fetchedAt))
    .limit(1);
  return row ?? null;
}
