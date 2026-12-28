import "server-only";
import { UNAVAILABLE_TAG } from "@/lib/events/types";
import { localToUtcIso } from "@/lib/events/time";
import { log } from "@/lib/log";
import { DEFAULT_TZ, isTimeZone, safely, type FeedEvent, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import type { SeatGeekArea } from "./sources";
import { cleanText, decodeEntities, safeUrl } from "./text";

// JamBase Data (data.jambase.com): licensed concert listings from DICE, See Tickets, Tixr, AXS,
// Ticketmaster and others. Buddy's key goes in a header and is never sent past a redirect.
// Calls beyond the plan's monthly quota are billed, not refused, so the quota is read (free) before
// every pull; feeds/ingest.ts also caps the pulls per day.

const API = "https://api.data.jambase.com/v3";
const PER_PAGE = 100;
export const JAMBASE_MAX_PAGES = 8;
export const JAMBASE_MIN_CALLS_LEFT = 50;
const MAX_LINEUP = 60;

// Nothing was pulled, on purpose: doesn't count as one of the day's pulls.
export class FeedSkipped extends Error {
  name = "FeedSkipped";
}

type Performer = { name?: unknown; genre?: unknown; "x-isHeadliner"?: unknown; "x-performanceRank"?: unknown };
type Offer = { url?: unknown; category?: unknown };
export type JamBaseEvent = {
  identifier?: unknown;
  name?: unknown;
  "x-customTitle"?: unknown;
  url?: unknown;
  image?: unknown;
  eventStatus?: unknown;
  // Venue-local times with no offset; the zone is on the venue's address.
  startDate?: unknown;
  doorTime?: unknown;
  isAccessibleForFree?: unknown;
  offers?: unknown;
  performer?: unknown;
  location?: { name?: unknown; address?: { "x-timezone"?: unknown } | null } | null;
};

// Some names arrive HTML-encoded several times over ("Big Sandy &amp;amp;amp; His Fly-Rite Boys"),
// so they're decoded until nothing changes, within a limit.
function text(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  let decoded = value;
  for (let i = 0; i < 6; i++) {
    const next = decodeEntities(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  return cleanText(decoded, max);
}

const list = <T>(value: unknown) => (Array.isArray(value) ? value : []) as T[];

// JamBase asks for its links to be used exactly as sent, so the original string is kept, not the
// URL parser's rewrite of it.
function exactHttps(value: unknown): string | null {
  if (typeof value !== "string" || /[\s\u0000-\u001f"<>]/.test(value)) return null;
  return safeUrl(value)?.startsWith("https:") ? value : null;
}

// Midnight stands for "time unknown" here, like a bare date: a made-up time would end up in plans.
function realTime(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T(?!00:00)\d{2}:\d{2}/.test(value) ? value : null;
}

function genreTags(performers: Performer[]) {
  const genres = performers.flatMap((p) => list<unknown>(p?.genre)).map((g) => text(g, 40)?.toLowerCase().replace(/-/g, " "));
  return genres.flatMap((g) => (!g ? [] : g === "edm" ? ["edm", "electronic", "dance"] : [g]));
}

export function normalizeJamBaseEvent(e: JamBaseEvent): FeedEvent | null {
  if (typeof e.identifier !== "string" || !/^jambase:\d+$/.test(e.identifier)) return null;
  const venue = text(e.location?.name, 120);
  const fullTitle = text(e["x-customTitle"], 200) ?? text(e.name, 200);
  const local = realTime(e.startDate) ?? realTime(e.doorTime);
  // A resale link is never used: without a primary seller, JamBase's own event page is.
  const primary = list<Offer>(e.offers).filter((o) => o?.category === "ticketingLinkPrimary");
  const url = primary.map((o) => exactHttps(o.url)).find((u) => u !== null) ?? exactHttps(e.url);
  if (!fullTitle || !local || !url) return null;
  // "Artist at Venue": the card already shows the venue.
  const suffix = venue ? ` at ${venue}` : "";
  const title = suffix && fullTitle.length > suffix.length && fullTitle.endsWith(suffix) ? fullTitle.slice(0, -suffix.length) : fullTitle;
  const zone = e.location?.address?.["x-timezone"];
  const timezone = isTimeZone(zone) ? zone : DEFAULT_TZ;
  const rank = (p: Performer) => (p?.["x-isHeadliner"] === true ? 0 : 1_000) + (typeof p?.["x-performanceRank"] === "number" ? p["x-performanceRank"] : 500);
  const performers = [...list<Performer>(e.performer)].sort((a, b) => rank(a) - rank(b));
  const off = e.eventStatus === "cancelled" || e.eventStatus === "postponed";
  return {
    source: "jambase",
    externalId: e.identifier,
    title,
    url,
    startAt: localToUtcIso(local, timezone),
    endAt: null,
    timezone,
    venue,
    neighborhood: null,
    priceCents: e.isAccessibleForFree === true ? 0 : null,
    soldOut: false,
    coverUrl: safeUrl(e.image),
    tags: [...new Set(["concert", "music", "live music", ...genreTags(performers).slice(0, 12), ...(off ? [UNAVAILABLE_TAG] : [])])],
    lineup: performers.map((p) => text(p?.name, 120)).filter((n): n is string => n !== null).slice(0, MAX_LINEUP),
  };
}

function call(path: string, key: string, fetchImpl?: FetchLike) {
  return fetchJson(`${API}${path}`, { fetchImpl, headers: { Authorization: `Bearer ${key}` }, maxRedirects: 0 });
}

async function checkQuota(key: string, fetchImpl?: FetchLike) {
  let quota: { remainingCalls?: unknown; noMonthlyCap?: unknown };
  try {
    quota = (await call("/quota", key, fetchImpl)) as typeof quota;
  } catch (error) {
    throw new FeedSkipped("skipped: couldn't read the quota", { cause: error });
  }
  if (quota?.noMonthlyCap === true) return;
  if (typeof quota?.remainingCalls !== "number") throw new FeedSkipped("skipped: couldn't read the quota");
  if (quota.remainingCalls < JAMBASE_MIN_CALLS_LEFT) throw new FeedSkipped(`skipped: only ${quota.remainingCalls} calls left this month`);
}

// The calendar day in San Francisco. In UTC, "today" is already tomorrow by late afternoon, which
// would leave out tonight's shows.
export function localDay(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export async function fetchJamBaseEvents({
  key,
  area,
  window,
  fetchImpl,
  onPage,
  onComplete,
}: {
  key: string;
  area: SeatGeekArea;
  window: PullWindow;
  fetchImpl?: FetchLike;
  // Saves each page as it arrives, so a pull that dies partway still keeps what it paid for.
  onPage?: (events: FeedEvent[]) => Promise<void>;
  // Called only when every event JamBase counted was read.
  onComplete?: () => void;
}): Promise<FeedEvent[]> {
  await checkQuota(key, fetchImpl);
  const out: FeedEvent[] = [];
  // An event can slide onto the next page mid-pull; saving it twice at once would fail.
  const seen = new Set<string>();
  let total = 0;
  let pages = 1;
  // One page at a time, as JamBase's docs ask.
  for (let page = 1; page <= Math.min(pages, JAMBASE_MAX_PAGES); page++) {
    const params = new URLSearchParams({
      geoLatitude: String(area.lat),
      geoLongitude: String(area.lon),
      geoRadiusAmount: String(area.rangeMiles),
      geoRadiusUnits: "mi",
      eventDateFrom: localDay(window.from),
      eventDateTo: localDay(window.to),
      perPage: String(PER_PAGE),
      page: String(page),
    });
    const body = (await call(`/events?${params}`, key, fetchImpl)) as {
      events?: unknown;
      pagination?: { totalItems?: unknown; totalPages?: unknown };
    };
    if (!Array.isArray(body?.events) || typeof body.pagination?.totalPages !== "number" || typeof body.pagination.totalItems !== "number") {
      throw new Error("unexpected response: no events list");
    }
    total = body.pagination.totalItems;
    pages = body.pagination.totalPages;
    const events: FeedEvent[] = [];
    for (const raw of body.events as JamBaseEvent[]) {
      if (typeof raw?.identifier !== "string" || seen.has(raw.identifier)) continue;
      seen.add(raw.identifier);
      const event = safely(() => normalizeJamBaseEvent(raw), null);
      if (event) events.push(event);
    }
    if (events.length) await onPage?.(events);
    out.push(...events);
  }
  // The Bay Area always has concerts: none means something is wrong, not a quiet month.
  if (!out.length) throw new Error("unexpected response: no usable events");
  const complete = seen.size === total;
  log("sources", "jambase pulled", { pages, total, kept: out.length, skipped: seen.size - out.length, complete });
  if (complete) onComplete?.();
  return out;
}
