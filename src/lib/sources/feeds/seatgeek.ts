import "server-only";
import { ALL_DAY_TAG, allDayStart, isTimeZone, MAX_EVENTS_PER_PULL, DEFAULT_TZ, safely, type FeedEvent, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import type { SeatGeekArea } from "./sources";
import { cleanText, labelTags, safeUrl } from "./text";

// SeatGeek's public events API: sports, concerts, theater and comedy. Needs only Buddy's
// client id (SEATGEEK_CLIENT_ID); it travels in the query string, so log.ts redacts client_id.

const SG_EVENTS = "https://api.seatgeek.com/2/events";
const MAX_PAGES = 5;

type Named = { name?: unknown; image?: unknown };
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
    coverUrl: safeUrl(performers[0]?.image),
    tags: [...new Set([...labelTags(labels), ...(allDay ? [ALL_DAY_TAG] : [])])],
    lineup: performers.map((p) => cleanText(p?.name, 120)).filter((n): n is string => n !== null).slice(0, 12),
  };
}

export async function fetchSeatGeekEvents(
  { clientId, area, window, fetchImpl }: { clientId: string; area: SeatGeekArea; window: PullWindow; fetchImpl?: FetchLike },
): Promise<FeedEvent[]> {
  const out: FeedEvent[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({
      client_id: clientId,
      lat: String(area.lat),
      lon: String(area.lon),
      range: `${area.rangeMiles}mi`,
      "datetime_utc.gte": window.from.toISOString().slice(0, 19),
      "datetime_utc.lte": window.to.toISOString().slice(0, 19),
      sort: "datetime_utc.asc",
      per_page: "100",
      page: String(page),
    });
    const body = (await fetchJson(`${SG_EVENTS}?${params}`, { fetchImpl })) as { events?: unknown; meta?: { total?: unknown; per_page?: unknown } };
    if (!Array.isArray(body?.events)) throw new Error("unexpected response: no events list");
    for (const e of body.events) {
      const event = safely(() => normalizeSeatGeekEvent((e ?? {}) as SeatGeekEvent), null);
      if (event) out.push(event);
    }
    const total = typeof body.meta?.total === "number" ? body.meta.total : 0;
    if (page * 100 >= total || out.length >= MAX_EVENTS_PER_PULL) break;
  }
  return out.slice(0, MAX_EVENTS_PER_PULL);
}
