import "server-only";
import type { NormalizedEvent } from "@/lib/events/types";
import { capRepeats, inWindow, isTimeZone, MAX_EVENTS_PER_PULL, DEFAULT_TZ, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import { cleanText, labelTags, safeUrl } from "./text";

// Alamo Drafthouse's public schedule (the JSON its own site loads). One market lists several
// cinemas; Buddy keeps one cinema per Source, since events rows carry no city.

export type AlamoFeed = { source: NormalizedEvent["source"]; market: string; cinemaSlug: string; venue: string };

type Session = {
  cinemaId?: unknown;
  presentationSlug?: unknown;
  businessDateClt?: unknown;
  showTimeUtc?: unknown;
  status?: unknown;
  isHidden?: unknown;
};
type Presentation = {
  slug?: unknown;
  superTitle?: unknown;
  eventType?: unknown;
  presentationAttributeSlugs?: unknown;
  show?: { title?: unknown; landscapeHeroImage?: { uri?: unknown } | null } | null;
};
export type AlamoSchedule = {
  data?: {
    market?: { cinemas?: { id?: unknown; slug?: unknown; timeZoneName?: unknown }[] }[];
    sessions?: Session[];
    presentations?: Presentation[];
  };
};

const SLUG = /^[a-z0-9-]{1,120}$/;

// One row per showtime, so a 9pm showing is still found after the 2pm one has started. Search
// shows each film once (search.ts), at its next showing in the dates asked for.
export function normalizeAlamoSchedule(feed: AlamoFeed, body: AlamoSchedule, window: PullWindow): NormalizedEvent[] {
  const data = body?.data;
  const cinemas = Array.isArray(data?.market) ? data.market.flatMap((m) => (Array.isArray(m?.cinemas) ? m.cinemas : [])) : [];
  const cinema = cinemas.find((c) => c?.slug === feed.cinemaSlug);
  if (!cinema || typeof cinema.id !== "string") throw new Error(`cinema ${feed.cinemaSlug} isn't in the schedule`);
  const timeZone = isTimeZone(cinema.timeZoneName) ? cinema.timeZoneName : DEFAULT_TZ;
  const presentations = new Map(
    (Array.isArray(data?.presentations) ? data.presentations : []).filter((p) => typeof p?.slug === "string").map((p) => [p.slug as string, p]),
  );
  const showings = new Map<string, { slug: string; startAt: string }>();
  for (const s of Array.isArray(data?.sessions) ? data.sessions : []) {
    if (s?.cinemaId !== cinema.id || s.isHidden === true) continue;
    if (typeof s.presentationSlug !== "string" || !SLUG.test(s.presentationSlug)) continue;
    if (typeof s.showTimeUtc !== "string" || typeof s.businessDateClt !== "string") continue;
    const start = new Date(`${s.showTimeUtc.replace(/Z$/, "")}Z`);
    if (!Number.isFinite(start.getTime())) continue;
    const startAt = start.toISOString();
    if (!inWindow(startAt, window)) continue;
    showings.set(`${s.presentationSlug}|${startAt}`, { slug: s.presentationSlug, startAt });
  }
  const out: NormalizedEvent[] = [];
  for (const { slug, startAt } of showings.values()) {
    const p = presentations.get(slug);
    const title = cleanText(p?.show?.title, 200);
    if (!title) continue;
    const prefix = cleanText(p?.superTitle, 60);
    const attributes = Array.isArray(p?.presentationAttributeSlugs) ? p.presentationAttributeSlugs : [];
    out.push({
      source: feed.source,
      // e.g. alamo_new_mission:paper-tiger:20261212T0200
      externalId: `${feed.source}:${slug}:${startAt.slice(0, 16).replace(/[-:]/g, "")}`,
      title: prefix ? `${prefix}: ${title}` : title,
      url: `https://drafthouse.com/${feed.market}/show/${slug}`,
      startAt,
      endAt: null,
      timezone: timeZone,
      venue: feed.venue,
      neighborhood: null,
      priceCents: null,
      soldOut: false,
      coverUrl: safeUrl(p?.show?.landscapeHeroImage?.uri),
      tags: [...new Set(["film", "movie", "cinema", "screening", ...labelTags([p?.eventType, ...attributes])])],
    });
  }
  // A film can show several times a day for weeks, so the caps here are higher than other feeds'.
  return capRepeats(out, 150).slice(0, MAX_EVENTS_PER_PULL * 3);
}

export async function fetchAlamoEvents(feed: AlamoFeed, window: PullWindow, fetchImpl?: FetchLike) {
  const body = await fetchJson(`https://drafthouse.com/s/mother/v2/schedule/market/${feed.market}`, { fetchImpl, maxBytes: 8 * 1024 * 1024 });
  return normalizeAlamoSchedule(feed, body as AlamoSchedule, window);
}
