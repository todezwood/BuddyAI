import "server-only";
import type { Db } from "@/lib/db";
import { countSourcePulls, finishSourceFetch, hideMissingEvents, lastSourceFetch, recordSourceFetch, reserveSourceFetch, upsertEvents } from "@/lib/events/store";
import { localToUtcIso } from "@/lib/events/time";
import type { FeedSourceId } from "@/lib/events/types";
import { log, logError, redactSecrets } from "@/lib/log";
import { DEFAULT_TZ } from "./common";
import type { FetchLike } from "./http";
import { FeedSkipped, localDay } from "./jambase";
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
  const source = FEED_SOURCES.find((s) => s.id === id);
  const refreshHours = source?.refreshHours ?? 24;
  const last = await lastSourceFetch(db, id, AREA);
  const wait = last?.status === "ok" ? refreshHours * HOUR : HOUR;
  if (last && now.getTime() - last.fetchedAt.getTime() < wait) {
    // While waiting out a failure, keep saying it failed, so it doesn't look like "no events".
    return last.status === "ok" ? { status: "cached" } : { status: "error", detail: last.detail ?? "" };
  }
  if (source?.maxPullsPerDay) return refreshMetered(db, id, now, pull, source.maxPullsPerDay, fetchImpl);
  try {
    const events = await pull(windowFrom(now), fetchImpl);
    await upsertEvents(db, events);
    await recordSourceFetch(db, { source: id, city: AREA, status: "ok", fetchedAt: now, eventCount: events.length });
    return { status: "fetched", count: events.length };
  } catch (error) {
    if (error instanceof FeedNotConfigured) return { status: "not_configured" };
    const detail = errorDetail(error);
    logError("sources", "feed pull failed", error, { source: id });
    await recordSourceFetch(db, { source: id, city: AREA, status: "error", fetchedAt: now, detail });
    return { status: "error", detail };
  }
}

function windowFrom(now: Date) {
  return { from: now, to: new Date(now.getTime() + FEED_WINDOW_DAYS * 24 * HOUR) };
}

// Saved in source_fetches, so no key may be in it.
function errorDetail(error: unknown) {
  return redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 300);
}

// A Source whose calls can cost money. The pull is written down before any call is made: if the
// database can't record it, nothing is spent, and a pull that dies partway still counts.
async function refreshMetered(db: Db, id: FeedSourceId, now: Date, pull: Puller, maxPerDay: number, fetchImpl?: FetchLike): Promise<FeedOutcome> {
  if ((await countSourcePulls(db, id, new Date(now.getTime() - 24 * HOUR))) >= maxPerDay) {
    return { status: "error", detail: "daily pull limit reached" };
  }
  const window = windowFrom(now);
  const fetchId = await reserveSourceFetch(db, { source: id, city: AREA, fetchedAt: now });
  let saved = false;
  let complete = false;
  try {
    const events = await pull(window, fetchImpl, {
      save: async (page) => {
        saved = true;
        await upsertEvents(db, page);
      },
      complete: () => {
        complete = true;
      },
    });
    if (!saved) await upsertEvents(db, events);
    if (complete) {
      // From tomorrow on: a show already under way today may have dropped off the list.
      const tomorrow = new Date(localToUtcIso(localDay(new Date(now.getTime() + 24 * HOUR)), DEFAULT_TZ));
      const swept = await hideMissingEvents(db, id, events.map((e) => e.externalId), tomorrow, window.to);
      if (swept.hidden || swept.refused) log("sources", swept.refused ? "too many events gone, hid none" : "hid events no longer listed", { source: id, ...swept });
    }
    await finishSourceFetch(db, fetchId, { status: "ok", eventCount: events.length, detail: null });
    return { status: "fetched", count: events.length };
  } catch (error) {
    const skipped = error instanceof FeedSkipped || error instanceof FeedNotConfigured;
    const detail = skipped && !errorDetail(error).startsWith("skipped:") ? "skipped: not configured" : errorDetail(error);
    logError("sources", skipped ? "feed pull skipped" : "feed pull failed", error, { source: id });
    await finishSourceFetch(db, fetchId, { status: "error", eventCount: 0, detail });
    return { status: "error", detail };
  }
}
