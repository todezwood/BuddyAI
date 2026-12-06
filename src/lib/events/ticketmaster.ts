import type { MusicEvent } from "./types";
import { localToUtcIso } from "./time";

// Ticketmaster Discovery API v2 (official; free key). Limits: 5,000 calls/day, 5 req/s,
// and deep paging stops at size * page < 1000.
// https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
const TM_EVENTS = "https://app.ticketmaster.com/discovery/v2/events.json";

// Geohashes for the Discovery API's `geoPoint` (latlong is deprecated).
export const TM_CITIES: Record<string, { geoPoint: string; radiusMiles: number }> = {
  "san francisco": { geoPoint: "9q8yy", radiusMiles: 40 },
  // 40 miles around SF already covers the East Bay.
  oakland: { geoPoint: "9q8yy", radiusMiles: 40 },
};

export function tmAreaForCity(city: string) {
  const key = city.split(",")[0].trim().toLowerCase();
  return TM_CITIES[key] ?? null;
}

export type TmEvent = {
  id: string;
  name: string;
  url?: string;
  dates?: {
    start?: { localDate?: string; localTime?: string; dateTime?: string; dateTBA?: boolean; timeTBA?: boolean };
    end?: { dateTime?: string } | null;
    timezone?: string;
    status?: { code?: string };
  };
  sales?: { public?: { startDateTime?: string; endDateTime?: string } };
  priceRanges?: { min?: number; max?: number; currency?: string }[];
  images?: { url: string; ratio?: string; width?: number }[];
  classifications?: {
    segment?: { name?: string };
    genre?: { name?: string };
    subGenre?: { name?: string };
  }[];
  _embedded?: {
    venues?: { name?: string; city?: { name?: string }; address?: { line1?: string } }[];
    attractions?: { name: string }[];
  };
};

type TmPage = {
  _embedded?: { events?: TmEvent[] };
  page?: { size: number; totalElements: number; totalPages: number; number: number };
};

// TM wants "YYYY-MM-DDTHH:mm:ssZ" with no milliseconds.
function tmDate(d: Date) {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function fetchTicketmasterMusic({
  apiKey,
  geoPoint,
  radiusMiles,
  from,
  to,
  maxPages = 5,
  fetchImpl = fetch,
}: {
  apiKey: string;
  geoPoint: string;
  radiusMiles: number;
  from: Date;
  to: Date;
  maxPages?: number;
  fetchImpl?: typeof fetch;
}): Promise<TmEvent[]> {
  const size = 199; // keeps (page + 1) * size under TM's 1000-result paging cap for 5 pages
  const events: TmEvent[] = [];
  for (let page = 0; page < maxPages && (page + 1) * size < 1000; page++) {
    const params = new URLSearchParams({
      apikey: apiKey,
      classificationName: "music",
      geoPoint,
      radius: String(radiusMiles),
      unit: "miles",
      startDateTime: tmDate(from),
      endDateTime: tmDate(to),
      sort: "date,asc",
      size: String(size),
      page: String(page),
    });
    const res = await fetchImpl(`${TM_EVENTS}?${params}`, { signal: AbortSignal.timeout(20_000) });
    // Never put the URL in the error: it carries the API key.
    if (res.status === 401) throw new Error("Ticketmaster rejected the API key (HTTP 401). Check TICKETMASTER_API_KEY.");
    if (!res.ok) throw new Error(`Ticketmaster failed: HTTP ${res.status}`);
    const body = (await res.json()) as TmPage;
    events.push(...(body._embedded?.events ?? []));
    if (!body.page || page + 1 >= body.page.totalPages) break;
    await new Promise((r) => setTimeout(r, 250)); // stay well under 5 req/s
  }
  return events;
}

// TM docs spell it "canceled"; accept both spellings.
const DROPPED_STATUSES = new Set(["canceled", "cancelled", "postponed"]);

export function normalizeTicketmasterEvent(e: TmEvent, now = new Date()): MusicEvent | null {
  const start = e.dates?.start;
  const timeZone = e.dates?.timezone ?? "America/Los_Angeles";
  const status = e.dates?.status?.code;
  if (!e.url || !start?.localDate || (status && DROPPED_STATUSES.has(status))) return null;

  const startAt = start.dateTime
    ? new Date(start.dateTime).toISOString()
    : localToUtcIso(`${start.localDate}T${start.localTime ?? "00:00:00"}`, timeZone);
  const mins = (e.priceRanges ?? []).map((p) => p.min).filter((n): n is number => typeof n === "number");
  const image = [...(e.images ?? [])]
    .filter((i) => i.ratio === "16_9")
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0] ?? e.images?.[0];
  const genreTags = (e.classifications ?? [])
    .flatMap((c) => [c.genre?.name, c.subGenre?.name])
    .filter((n): n is string => Boolean(n) && n !== "Undefined" && n !== "Other")
    .map((n) => n.toLowerCase());
  const venue = e._embedded?.venues?.[0];

  return {
    source: "ticketmaster",
    externalId: `tm:${e.id}`,
    title: e.name,
    url: e.url,
    startAt,
    endAt: e.dates?.end?.dateTime ? new Date(e.dates.end.dateTime).toISOString() : null,
    timezone: timeZone,
    venue: venue?.name ?? null,
    neighborhood: venue?.city?.name ?? null,
    priceCents: mins.length ? Math.round(Math.min(...mins) * 100) : null,
    // "offsale" also covers shows whose sale hasn't opened yet; only call it ended when it has.
    soldOut: status === "offsale" && salesStarted(e, now),
    coverUrl: image?.url ?? null,
    tags: ["music", "concert", ...new Set(genreTags)],
    lineup: (e._embedded?.attractions ?? []).map((a) => a.name),
  };
}

function salesStarted(e: TmEvent, now: Date) {
  const start = e.sales?.public?.startDateTime;
  return !start || new Date(start).getTime() <= now.getTime();
}
