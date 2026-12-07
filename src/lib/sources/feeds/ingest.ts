import "server-only";
import type { Db } from "@/lib/db";
import { lastSourceFetch, recordSourceFetch, upsertEvents } from "@/lib/events/store";
import type { FeedSourceId } from "@/lib/events/types";
import { logError } from "@/lib/log";
import type { FetchLike } from "./http";
import { feedConfigured, FeedNotConfigured, PULLERS, type Puller } from "./pull";
import { FEED_SOURCES } from "./sources";

// Pull each feed Source at most once per refresh window and keep its events in the events table.
// A failure never removes earlier rows (plans point at them; rows are never deleted), and the
// next try waits an hour.

const HOUR = 60 * 60 * 1000;
export const FEED_WINDOW_DAYS = 45;
// source_fetches needs a city; feeds are pulled for their whole area at once.
const AREA = "area";

export type FeedOutcome =
  | { status: "fetched"; count: number }
  | { status: "cached" | "not_configured" }
  | { status: "error"; detail: string };

const inFlight = new Map<FeedSourceId, Promise<FeedOutcome>>();

export function refreshFeed(
  db: Db,
  id: FeedSourceId,
  { now = new Date(), pullers = PULLERS, fetchImpl }: { now?: Date; pullers?: Record<FeedSourceId, Puller>; fetchImpl?: FetchLike } = {},
): Promise<FeedOutcome> {
  // Concurrent searches share one pull.
  const pending = inFlight.get(id);
  if (pending) return pending;
  const run = refresh(db, id, now, pullers[id], fetchImpl).finally(() => inFlight.delete(id));
  inFlight.set(id, run);
  return run;
}

async function refresh(db: Db, id: FeedSourceId, now: Date, pull: Puller, fetchImpl?: FetchLike): Promise<FeedOutcome> {
  if (!feedConfigured(id)) return { status: "not_configured" };
  const refreshHours = FEED_SOURCES.find((s) => s.id === id)?.refreshHours ?? 24;
  const last = await lastSourceFetch(db, id, AREA);
  const wait = last?.status === "ok" ? refreshHours * HOUR : HOUR;
  if (last && now.getTime() - last.fetchedAt.getTime() < wait) {
    // While waiting out a failure, keep saying it failed, so it doesn't look like "no events".
    return last.status === "ok" ? { status: "cached" } : { status: "error", detail: last.detail ?? "" };
  }
  try {
    const events = await pull({ from: now, to: new Date(now.getTime() + FEED_WINDOW_DAYS * 24 * HOUR) }, fetchImpl);
    await upsertEvents(db, events);
    await recordSourceFetch(db, { source: id, city: AREA, status: "ok", fetchedAt: now, eventCount: events.length });
    return { status: "fetched", count: events.length };
  } catch (error) {
    if (error instanceof FeedNotConfigured) return { status: "not_configured" };
    const detail = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300);
    logError("sources", "feed pull failed", error, { source: id });
    await recordSourceFetch(db, { source: id, city: AREA, status: "error", fetchedAt: now, detail });
    return { status: "error", detail };
  }
}
