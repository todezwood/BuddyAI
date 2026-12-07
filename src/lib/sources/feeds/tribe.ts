import "server-only";
import { localToUtcIso } from "@/lib/events/time";
import type { NormalizedEvent } from "@/lib/events/types";
import { ALL_DAY_TAG, allDayStart, capRepeats, inWindow, isTimeZone, safely, MAX_EVENTS_PER_PULL, ymd, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import { cleanText, labelTags, parsePriceCents, safeUrl } from "./text";

// The Events Calendar (a WordPress plugin many venues use) publishes a public REST API:
// /wp-json/tribe/events/v1/events.

export type TribeFeed = {
  source: NormalizedEvent["source"];
  baseUrl: string;
  timeZone: string;
  tags: string[];
  // Used when an event names no venue (single-venue sites often leave it empty).
  venue?: string;
  // Some sites redirect any query string to plain http; for those, only the default first page
  // (the next upcoming events) is read.
  noQuery?: boolean;
};

type TribeTerm = { name?: unknown };
export type TribeEvent = {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  status?: unknown;
  hide_from_listings?: unknown;
  all_day?: unknown;
  start_date?: unknown;
  end_date?: unknown;
  utc_start_date?: unknown;
  utc_end_date?: unknown;
  timezone?: unknown;
  cost?: unknown;
  venue?: unknown;
  image?: unknown;
  categories?: unknown;
  tags?: unknown;
};

const MAX_PAGES = 6;

function names(terms: unknown): unknown[] {
  return Array.isArray(terms) ? terms.map((t: TribeTerm) => t?.name) : [];
}

function toIso(local: unknown, utc: unknown, zone: string, zoneIsReal: boolean): string | null {
  // Some sites store a bare offset ("UTC+0") as the zone while their times are really local, so
  // the UTC fields are only trusted alongside a real zone name.
  if (zoneIsReal && typeof utc === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(utc)) {
    const date = new Date(`${utc.replace(" ", "T")}Z`);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (typeof local === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(local)) {
    try {
      return localToUtcIso(local.replace(" ", "T"), zone);
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeTribeEvent(feed: TribeFeed, e: TribeEvent): NormalizedEvent | null {
  if (e.status !== undefined && e.status !== "publish") return null;
  if (e.hide_from_listings === true) return null;
  const title = cleanText(e.title, 200);
  const url = safeUrl(e.url);
  if (!title || !url || (typeof e.id !== "number" && typeof e.id !== "string")) return null;
  const zoneIsReal = isTimeZone(e.timezone);
  const zone = zoneIsReal ? (e.timezone as string) : feed.timeZone;
  const allDay = e.all_day === true;
  const startAt = allDay && typeof e.start_date === "string" ? allDayStart(e.start_date, zone) : toIso(e.start_date, e.utc_start_date, zone, zoneIsReal);
  if (!startAt) return null;
  const endAt = allDay ? null : toIso(e.end_date, e.utc_end_date, zone, zoneIsReal);
  const venue =
    (e.venue && typeof e.venue === "object" && !Array.isArray(e.venue) ? cleanText((e.venue as { venue?: unknown }).venue, 120) : null) ??
    feed.venue ??
    null;
  const image = e.image && typeof e.image === "object" ? safeUrl((e.image as { url?: unknown }).url) : null;
  return {
    source: feed.source,
    externalId: `${feed.source}:${e.id}`,
    title,
    url,
    startAt,
    endAt,
    timezone: zone,
    venue,
    neighborhood: null,
    priceCents: parsePriceCents(e.cost),
    soldOut: false,
    coverUrl: image,
    tags: [...new Set([...feed.tags, ...labelTags([...names(e.categories), ...names(e.tags)]), ...(allDay ? [ALL_DAY_TAG] : [])])],
  };
}

export async function fetchTribeEvents(feed: TribeFeed, window: PullWindow, fetchImpl?: FetchLike): Promise<NormalizedEvent[]> {
  const out: NormalizedEvent[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({ per_page: "50", page: String(page), start_date: ymd(window.from), end_date: ymd(window.to) });
    const url = `${feed.baseUrl}/wp-json/tribe/events/v1/events${feed.noQuery ? "" : `?${params}`}`;
    const body = (await fetchJson(url, { fetchImpl })) as {
      events?: unknown;
      total_pages?: unknown;
    };
    if (!Array.isArray(body?.events)) throw new Error("unexpected response: no events list");
    for (const e of body.events) {
      const event = safely(() => normalizeTribeEvent(feed, (e ?? {}) as TribeEvent), null);
      if (event && inWindow(event.startAt, window)) out.push(event);
    }
    if (feed.noQuery || typeof body.total_pages !== "number" || page >= body.total_pages || out.length >= MAX_EVENTS_PER_PULL * 2) break;
  }
  return capRepeats(out).slice(0, MAX_EVENTS_PER_PULL);
}
