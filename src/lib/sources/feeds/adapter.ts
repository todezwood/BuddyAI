import "server-only";
import { getUpcomingEvents } from "@/lib/events/store";
import type { FeedSourceId } from "@/lib/events/types";
import type { DiscoveryAdapter } from "../adapters";
import { coversCity } from "../registry";
import type { SourceDefinition } from "../types";
import { dayKey } from "@/app/_components/format";
import { ALL_DAY_TAG } from "./common";
import { FEED_WINDOW_DAYS, refreshFeed, type FeedOutcome } from "./ingest";
import { feedConfigured } from "./pull";
import { rankEvents } from "./search";
import { FEED_SOURCES } from "./sources";

// One adapter per feed Source, so each has its own deadline and report: a slow SeatGeek never
// holds back Alamo's results. A search waits briefly for a due refresh, then answers from the
// saved rows; a refresh that runs long finishes in the background for the next search.

const PER_SOURCE = 12;
// Far above what one Source keeps in its 45-day window (Alamo: up to 900 showtimes per pull).
const MAX_CANDIDATES = 5_000;
const DAY = 24 * 60 * 60 * 1000;
export const INLINE_REFRESH_MS = 6_000;

export async function refreshWithin(promise: Promise<FeedOutcome>, ms: number): Promise<FeedOutcome | "slow"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"slow">((resolve) => {
    timer = setTimeout(() => resolve("slow"), ms);
  });
  try {
    return await Promise.race([promise, slow]);
  } finally {
    clearTimeout(timer);
  }
}

export function feedAdapter(source: SourceDefinition & { id: FeedSourceId }, { inlineMs = INLINE_REFRESH_MS } = {}): DiscoveryAdapter {
  return {
    id: source.id,
    sources: [source.id],
    async run(query, { db, user, now = new Date() }) {
      if (query.byMyArtists || !query.query) return { listings: [], reports: [] };
      if (!coversCity(source, query.location ?? user.city)) {
        return { listings: [], reports: [{ source: source.id, status: "unsupported_city" }] };
      }
      if (!feedConfigured(source.id)) return { listings: [], reports: [{ source: source.id, status: "not_configured" }] };
      const outcome = await refreshWithin(refreshFeed(db, source.id, { now }), inlineMs);
      if (outcome !== "slow" && outcome.status === "not_configured") {
        return { listings: [], reports: [{ source: source.id, status: "not_configured" }] };
      }
      const from = query.after ? new Date(query.after) : now;
      const windowEnd = new Date(now.getTime() + FEED_WINDOW_DAYS * DAY);
      const to = query.before ? new Date(Math.min(new Date(query.before).getTime(), windowEnd.getTime())) : windowEnd;
      // Every saved row in the window reaches the search (Alamo alone keeps hundreds of showtimes),
      // plus today's all-day listings: stored at 10am, they stay findable for the rest of the day.
      const upcoming = await getUpcomingEvents(db, [source.id], from, to, MAX_CANDIDATES);
      const earlierToday = (await getUpcomingEvents(db, [source.id], new Date(from.getTime() - DAY), from, MAX_CANDIDATES)).filter(
        (e) =>
          e.tags.includes(ALL_DAY_TAG) &&
          e.startAt < from.toISOString() &&
          e.startAt <= to.toISOString() &&
          dayKey(e.startAt, e.timezone) >= dayKey(from.toISOString(), e.timezone),
      );
      const rows = [...earlierToday, ...upcoming];
      const listings = rankEvents(rows, query.query).slice(0, PER_SOURCE);
      const failed = outcome !== "slow" && outcome.status === "error";
      return {
        listings,
        reports: [
          failed && !listings.length
            ? { source: source.id, status: "error", note: "Couldn't reach it just now." }
            : { source: source.id, status: listings.length ? "ready" : "no_results" },
        ],
      };
    },
  };
}

export const FEED_ADAPTERS: DiscoveryAdapter[] = FEED_SOURCES.map((s) => feedAdapter(s));
