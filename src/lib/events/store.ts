import { and, desc, eq, gt, gte, inArray, lte, not, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { EventCard } from "@/lib/chat/types";
import { UNAVAILABLE_TAG, type EventSource, type FeedSourceId, type MusicEvent, type NormalizedEvent } from "./types";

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
        ...(r.tags.includes(UNAVAILABLE_TAG) ? { unavailable: true } : {}),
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

const isHidden = sql`${schema.events.tags} @> ${JSON.stringify([UNAVAILABLE_TAG])}::jsonb`;

// Upcoming events from the given Sources, soonest first. Each query names its Sources: the table
// holds every Source's rows with no city column, so nothing may read it by date alone. Events that
// were cancelled or taken down are left out.
export async function getUpcomingEvents(db: Db, sources: EventSource[], from: Date, to: Date, limit = 500) {
  if (!sources.length) return [];
  const rows = await db
    .select()
    .from(schema.events)
    .where(and(inArray(schema.events.source, sources), gte(schema.events.startAt, from), lte(schema.events.startAt, to), not(isHidden)))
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

// Hides a Source's saved events between two times that its latest full list no longer has; a later
// pull that includes one shows it again (the upsert replaces its tags). If more would go than stay,
// the list is more likely wrong than the events gone, so none are hidden.
export async function hideMissingEvents(db: Db, source: FeedSourceId, listed: string[], from: Date, to: Date) {
  const rows = await db
    .select({ id: schema.events.id, externalId: schema.events.externalId })
    .from(schema.events)
    .where(and(eq(schema.events.source, source), gte(schema.events.startAt, from), lte(schema.events.startAt, to), not(isHidden)));
  const known = new Set(listed);
  const gone = rows.filter((r) => !known.has(r.externalId));
  if (gone.length > rows.length - gone.length) return { hidden: 0, refused: gone.length };
  if (gone.length) {
    await db
      .update(schema.events)
      .set({ tags: sql`${schema.events.tags} || ${JSON.stringify([UNAVAILABLE_TAG])}::jsonb` })
      .where(inArray(schema.events.id, gone.map((r) => r.id)));
  }
  return { hidden: gone.length, refused: 0 };
}

// For Sources whose calls cost money: a pull is recorded before it starts, as an error until it ends.
export async function reserveSourceFetch(db: Db, fetch: { source: FetchSource; city: string; fetchedAt: Date }) {
  const [row] = await db
    .insert(schema.sourceFetches)
    .values({ ...fetch, status: "error", detail: "started" })
    .returning({ id: schema.sourceFetches.id });
  return row.id;
}

export async function finishSourceFetch(db: Db, id: string, result: { status: "ok" | "error"; eventCount: number; detail: string | null }) {
  await db.update(schema.sourceFetches).set(result).where(eq(schema.sourceFetches.id, id));
}

// Pulls since a time that may have made calls: finished, failed or cut off, but not skipped ones.
export async function countSourcePulls(db: Db, source: FetchSource, since: Date) {
  const rows = await db
    .select({ detail: schema.sourceFetches.detail })
    .from(schema.sourceFetches)
    .where(and(eq(schema.sourceFetches.source, source), gt(schema.sourceFetches.fetchedAt, since)));
  return rows.filter((r) => !r.detail?.startsWith("skipped:")).length;
}
