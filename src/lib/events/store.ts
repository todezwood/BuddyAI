import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { MusicEvent } from "./types";

type FetchSource = "resident_advisor" | "ticketmaster";

export async function upsertMusicEvents(db: Db, events: MusicEvent[]) {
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
    lineup: e.lineup,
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
