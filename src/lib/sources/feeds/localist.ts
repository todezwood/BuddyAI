import "server-only";
import type { NormalizedEvent } from "@/lib/events/types";
import { ALL_DAY_TAG, allDayStart, capRepeats, inWindow, MAX_EVENTS_PER_PULL, safely, type PullWindow } from "./common";
import { fetchJson, type FetchLike } from "./http";
import { cleanText, labelTags, parsePriceCents, safeUrl } from "./text";

// Localist, the calendar many universities use, publishes a public API: /api/2/events.

export type LocalistFeed = {
  source: NormalizedEvent["source"];
  baseUrl: string;
  timeZone: string;
  tags: string[];
  // Keep only events open to one of these audiences (campus calendars list staff meetings too).
  audiences: string[];
};

type Term = { name?: unknown };
export type LocalistEvent = {
  id?: unknown;
  title?: unknown;
  localist_url?: unknown;
  photo_url?: unknown;
  location_name?: unknown;
  experience?: unknown;
  free?: unknown;
  ticket_cost?: unknown;
  keywords?: unknown;
  tags?: unknown;
  filters?: { event_types?: unknown; event_audience?: unknown } | null;
  event_instances?: unknown;
};

const MAX_PAGES = 3;

function termNames(terms: unknown): string[] {
  return Array.isArray(terms) ? terms.map((t: Term) => t?.name).filter((n): n is string => typeof n === "string") : [];
}

export function normalizeLocalistEvent(feed: LocalistFeed, e: LocalistEvent, window: PullWindow): NormalizedEvent[] {
  if (e.experience === "virtual") return [];
  // Calendar bookkeeping, not things to go to.
  if (termNames(e.filters?.event_types).some((t) => /academic date|deadline|office hours|meeting/i.test(t))) return [];
  const audiences = termNames(e.filters?.event_audience);
  if (!audiences.some((a) => feed.audiences.includes(a))) return [];
  const title = cleanText(e.title, 200);
  const url = safeUrl(e.localist_url);
  if (!title || !url || (typeof e.id !== "number" && typeof e.id !== "string")) return [];
  const words = [...termNames(e.filters?.event_types), ...(Array.isArray(e.keywords) ? e.keywords : []), ...(Array.isArray(e.tags) ? e.tags : [])];
  const base = {
    source: feed.source,
    title,
    url,
    timezone: feed.timeZone,
    venue: cleanText(e.location_name, 120),
    neighborhood: null,
    priceCents: e.free === true ? 0 : parsePriceCents(typeof e.ticket_cost === "string" && /^\d+(\.\d+)?$/.test(e.ticket_cost.trim()) ? `$${e.ticket_cost}` : e.ticket_cost),
    soldOut: false,
    coverUrl: safeUrl(e.photo_url),
  };
  const instances = Array.isArray(e.event_instances) ? e.event_instances : [];
  return instances.flatMap((wrapper: { event_instance?: { id?: unknown; start?: unknown; end?: unknown; all_day?: unknown } }) => {
    const instance = wrapper?.event_instance;
    if (!instance || typeof instance.start !== "string" || (typeof instance.id !== "number" && typeof instance.id !== "string")) return [];
    const parsed = new Date(instance.start);
    if (!Number.isFinite(parsed.getTime())) return [];
    const allDay = instance.all_day === true;
    const startAt = allDay ? allDayStart(instance.start, feed.timeZone) : parsed.toISOString();
    if (!inWindow(startAt, window)) return [];
    const end = typeof instance.end === "string" ? new Date(instance.end) : null;
    return [
      {
        ...base,
        externalId: `${feed.source}:${instance.id}`,
        startAt,
        endAt: !allDay && end && Number.isFinite(end.getTime()) ? end.toISOString() : null,
        tags: [...new Set([...feed.tags, ...labelTags(words), ...(allDay ? [ALL_DAY_TAG] : [])])],
      },
    ];
  });
}

export async function fetchLocalistEvents(feed: LocalistFeed, window: PullWindow, fetchImpl?: FetchLike): Promise<NormalizedEvent[]> {
  const days = Math.max(1, Math.ceil((window.to.getTime() - window.from.getTime()) / 86_400_000));
  const out: NormalizedEvent[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const params = new URLSearchParams({ days: String(Math.min(days, 90)), pp: "100", page: String(page) });
    const body = (await fetchJson(`${feed.baseUrl}/api/2/events?${params}`, { fetchImpl })) as {
      events?: unknown;
      page?: { total?: unknown };
    };
    if (!Array.isArray(body?.events)) throw new Error("unexpected response: no events list");
    for (const wrapper of body.events) out.push(...safely(() => normalizeLocalistEvent(feed, (wrapper?.event ?? {}) as LocalistEvent, window), []));
    if (typeof body.page?.total !== "number" || page >= body.page.total) break;
  }
  return capRepeats(out).slice(0, MAX_EVENTS_PER_PULL);
}
