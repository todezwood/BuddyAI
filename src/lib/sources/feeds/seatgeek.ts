import "server-only";
import { ALL_DAY_TAG, allDayStart, isTimeZone, DEFAULT_TZ, safely, type FeedEvent, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import type { SeatGeekArea } from "./sources";
import { cleanText, labelTags, safeUrl } from "./text";

// SeatGeek's public events API: sports, concerts, theater and comedy. Needs only Buddy's
// client id (SEATGEEK_CLIENT_ID); it travels in the query string, so log.ts redacts client_id.

const SG_EVENTS = "https://api.seatgeek.com/2/events";
const PER_PAGE = 100;
// Every performer is kept for artist matching; a festival bill can run long.
const MAX_LINEUP = 60;
const MAX_PAGES = 5;
// The Bay Area has about 300 SeatGeek events every two weeks, so one soonest-first list capped at
// 300 stopped after 13 days. The window is split into slices, each paged on its own, so a busy
// week can't push later weeks out; each slice holds up to MAX_PAGES pages.
const SLICES = 3;
export const SEATGEEK_MAX_EVENTS = SLICES * MAX_PAGES * PER_PAGE;

type Named = { name?: unknown; image?: unknown; images?: unknown };
export type SeatGeekEvent = {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  type?: unknown;
  datetime_utc?: unknown;
  datetime_local?: unknown;
  date_tbd?: unknown;
  datetime_tbd?: unknown;
  time_tbd?: unknown;
  taxonomies?: unknown;
  performers?: unknown;
  venue?: { name?: unknown; timezone?: unknown } | null;
  stats?: { lowest_price?: unknown } | null;
};

// The first picture any performer has: `image`, or one of the sizes under `images` (largest
// first). Protocol-relative links ("//seatgeek.com/...") are read as https.
const IMAGE_SIZES = ["huge", "large", "medium", "small"];

function asUrl(value: unknown) {
  return safeUrl(typeof value === "string" && value.startsWith("//") ? `https:${value}` : value);
}

export function performerImage(performers: Named[]): string | null {
  for (const p of performers) {
    const direct = asUrl(p?.image);
    if (direct) return direct;
    const images = p?.images && typeof p.images === "object" ? (p.images as Record<string, unknown>) : {};
    const keys = [...IMAGE_SIZES.filter((k) => k in images), ...Object.keys(images).filter((k) => !IMAGE_SIZES.includes(k))];
    for (const key of keys) {
      const url = asUrl(images[key]);
      if (url) return url;
    }
  }
  return null;
}

export function normalizeSeatGeekEvent(e: SeatGeekEvent): FeedEvent | null {
  if (e.date_tbd === true || e.datetime_tbd === true) return null;
  if (typeof e.id !== "number" && typeof e.id !== "string") return null;
  const title = cleanText(e.title, 200);
  const url = safeUrl(e.url);
  if (!title || !url) return null;
  const timezone = isTimeZone(e.venue?.timezone) ? (e.venue!.timezone as string) : DEFAULT_TZ;
  const allDay = e.time_tbd === true;
  let startAt: string | null = null;
  if (allDay && typeof e.datetime_local === "string") startAt = allDayStart(e.datetime_local, timezone);
  else if (typeof e.datetime_utc === "string") {
    const d = new Date(`${e.datetime_utc.replace(/Z$/, "")}Z`);
    if (Number.isFinite(d.getTime())) startAt = d.toISOString();
  }
  if (!startAt) return null;
  const performers = (Array.isArray(e.performers) ? e.performers : []) as Named[];
  const labels = [e.type, ...(Array.isArray(e.taxonomies) ? (e.taxonomies as Named[]).map((t) => t?.name) : [])];
  const lowest = e.stats?.lowest_price;
  return {
    source: "seatgeek",
    externalId: `seatgeek:${e.id}`,
    title,
    url,
    startAt,
    endAt: null,
    timezone,
    venue: cleanText(e.venue?.name, 120),
    neighborhood: null,
    priceCents: typeof lowest === "number" && Number.isFinite(lowest) && lowest >= 0 ? Math.round(lowest * 100) : null,
    soldOut: false,
    coverUrl: performerImage(performers),
    tags: [...new Set([...labelTags(labels), ...(allDay ? [ALL_DAY_TAG] : [])])],
    lineup: performers.map((p) => cleanText(p?.name, 120)).filter((n): n is string => n !== null).slice(0, MAX_LINEUP),
  };
}

async function fetchSlice(clientId: string, area: SeatGeekArea, from: Date, to: Date, fetchImpl?: FetchLike): Promise<FeedEvent[]> {
  const out: FeedEvent[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({
      client_id: clientId,
      lat: String(area.lat),
      lon: String(area.lon),
      range: `${area.rangeMiles}mi`,
      "datetime_utc.gte": from.toISOString().slice(0, 19),
      "datetime_utc.lte": to.toISOString().slice(0, 19),
      sort: "datetime_utc.asc",
      per_page: String(PER_PAGE),
      page: String(page),
    });
    const body = (await fetchJson(`${SG_EVENTS}?${params}`, { fetchImpl })) as { events?: unknown; meta?: { total?: unknown } };
    if (!Array.isArray(body?.events)) throw new Error("unexpected response: no events list");
    for (const e of body.events) {
      const event = safely(() => normalizeSeatGeekEvent((e ?? {}) as SeatGeekEvent), null);
      if (event) out.push(event);
    }
    const total = typeof body.meta?.total === "number" ? body.meta.total : 0;
    if (page * PER_PAGE >= total || body.events.length < PER_PAGE) break;
  }
  return out;
}

export async function fetchSeatGeekEvents(
  { clientId, area, window, fetchImpl }: { clientId: string; area: SeatGeekArea; window: PullWindow; fetchImpl?: FetchLike },
): Promise<FeedEvent[]> {
  const span = (window.to.getTime() - window.from.getTime()) / SLICES;
  const slices = Array.from({ length: SLICES }, (_, i) => ({
    from: new Date(window.from.getTime() + i * span),
    to: i === SLICES - 1 ? window.to : new Date(window.from.getTime() + (i + 1) * span),
  }));
  // The slices share their edges, so an event exactly on one is kept once.
  const results = await Promise.all(slices.map((s) => fetchSlice(clientId, area, s.from, s.to, fetchImpl)));
  const byId = new Map<string, FeedEvent>();
  for (const event of results.flat()) if (!byId.has(event.externalId)) byId.set(event.externalId, event);
  return [...byId.values()].sort((a, b) => a.startAt.localeCompare(b.startAt)).slice(0, SEATGEEK_MAX_EVENTS);
}
