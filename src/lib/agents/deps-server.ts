import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { formatPrice, formatWhen } from "@/app/_components/format";
import { normalizeLumaSearchEvent } from "@/lib/events/luma";
import { upsertEvents } from "@/lib/events/store";
import { createCalendarEvent } from "@/lib/google";
import { logError } from "@/lib/log";
import { getLumaConnection } from "@/lib/luma/store";
import { searchLumaEvents } from "@/lib/luma/mcp";
import { findShowsForUser } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { getFullProfile } from "@/lib/profile/store";
import type { NormalizedEvent } from "@/lib/events/types";
import type { ScoutEvent } from "./decide";
import { claudeDecider } from "./decide-claude";
import type { AgentDeps } from "./deps";
import { googleCalendarProvider } from "./google-calendar";

export function productionDeps(db: Db): AgentDeps {
  return {
    decider: claudeDecider,
    calendar: googleCalendarProvider(db),
    now: () => new Date(),
    findScoutEvents: (userId) => findScoutEvents(db, userId),
    async writeCalendarEvent(organizerId, event) {
      const [user] = await db
        .select({ refreshToken: schema.users.googleRefreshToken })
        .from(schema.users)
        .where(eq(schema.users.id, organizerId));
      if (!user?.refreshToken) return null;
      return createCalendarEvent(user.refreshToken, event);
    },
  };
}

const WEEK_MS = 7 * 24 * 3600_000;

// The scout's shortlist: this week's shows by artists they play (if Spotify is connected) and
// Luma results for their top interests (if Luma is connected). Each source fails on its own.
async function findScoutEvents(db: Db, userId: string): Promise<ScoutEvent[]> {
  const [user] = await db.select({ city: schema.users.city }).from(schema.users).where(eq(schema.users.id, userId));
  if (!user) return [];
  const now = Date.now();
  const found: NormalizedEvent[] = [];

  if (await getSpotifyConnection(db, userId)) {
    try {
      const { matches } = await findShowsForUser(db, userId, user.city);
      found.push(...matches.slice(0, 8).map((m) => m.event));
    } catch (error) {
      logError("agents", "scout music failed", error, { user: userId });
    }
  }

  if (await getLumaConnection(db, userId)) {
    const profile = await getFullProfile(db, userId);
    const queries = (profile?.interests ?? [])
      .filter((i) => i.enthusiasm !== "low")
      .flatMap((i) => i.likes.slice(0, 1))
      .slice(0, 3);
    for (const query of queries) {
      try {
        const result = await searchLumaEvents(db, userId, {
          query,
          location: user.city,
          after: new Date(now).toISOString(),
          before: new Date(now + WEEK_MS).toISOString(),
        });
        const events = result.events.slice(0, 6).map((e) => normalizeLumaSearchEvent(e, [query]));
        await upsertEvents(db, events);
        found.push(...events);
      } catch (error) {
        logError("agents", "scout luma failed", error, { user: userId, query });
      }
    }
  }

  const unique = new Map(found.map((e) => [e.externalId, e]));
  return [...unique.values()]
    .filter((e) => {
      const start = new Date(e.startAt).getTime();
      return !e.soldOut && start > now + 2 * 3600_000 && start < now + WEEK_MS;
    })
    .slice(0, 15)
    .map((e) => ({
      id: e.externalId,
      title: e.title,
      when: formatWhen(e.startAt, e.timezone),
      venue: e.venue ?? e.neighborhood,
      price: e.priceCents == null ? null : formatPrice(e.priceCents),
      tags: e.tags,
    }));
}
