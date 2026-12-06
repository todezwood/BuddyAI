import type { Db } from "@/lib/db";
import { fetchRaListings, normalizeRaListing, raAreaForCity, RaBlockedError } from "./ra";
import { fetchTicketmasterMusic, normalizeTicketmasterEvent, tmAreaForCity } from "./ticketmaster";
import { lastSourceFetch, recordSourceFetch, upsertMusicEvents } from "./store";
import type { MusicEvent } from "./types";
import { logError } from "@/lib/log";

const HOUR = 60 * 60 * 1000;
// After a success or a block, wait a day. After an ordinary error, try again in an hour.
const COOLDOWN = { ok: 24 * HOUR, blocked: 24 * HOUR, error: HOUR } as const;
export const MUSIC_WINDOW_DAYS = 45;

type Source = "resident_advisor" | "ticketmaster";

export type SourceOutcome =
  | { source: Source; status: "fetched"; count: number }
  | { source: Source; status: "cached" | "unsupported_city" | "not_configured" }
  | { source: Source; status: "blocked" | "error"; detail: string };

export type MusicFetchers = {
  resident_advisor: (city: string, from: Date, to: Date) => Promise<MusicEvent[] | null>;
  ticketmaster: (city: string, from: Date, to: Date) => Promise<MusicEvent[] | null>;
};

// null = this source doesn't cover the city / isn't configured.
export const liveFetchers: MusicFetchers = {
  async resident_advisor(city, from, to) {
    const area = raAreaForCity(city);
    if (!area) return null;
    const listings = await fetchRaListings({ areaId: area.id, from, to, maxPages: 8 });
    return listings.map((l) => normalizeRaListing(l, area.timeZone));
  },
  async ticketmaster(city, from, to) {
    const apiKey = process.env.TICKETMASTER_API_KEY;
    const area = tmAreaForCity(city);
    if (!apiKey) throw new NotConfigured();
    if (!area) return null;
    const events = await fetchTicketmasterMusic({ apiKey, ...area, from, to });
    return events.map((e) => normalizeTicketmasterEvent(e)).filter((e): e is MusicEvent => e !== null);
  },
};

class NotConfigured extends Error {}

const inFlight = new Map<string, Promise<SourceOutcome[]>>();

// Pull each source at most once per cooldown window and cache the shows in `events`.
// A failure never wipes earlier results: the page keeps showing the last good pull.
export function refreshCityMusicEvents(
  db: Db,
  city: string,
  { now = new Date(), fetchers = liveFetchers }: { now?: Date; fetchers?: MusicFetchers } = {},
): Promise<SourceOutcome[]> {
  // Concurrent page loads share one pull instead of hitting the sources twice.
  const key = city.toLowerCase();
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = refresh(db, city, now, fetchers).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function refresh(db: Db, city: string, now: Date, fetchers: MusicFetchers) {
  const from = now;
  const to = new Date(now.getTime() + MUSIC_WINDOW_DAYS * 24 * HOUR);
  const sources: Source[] = ["resident_advisor", "ticketmaster"];

  return Promise.all(
    sources.map(async (source): Promise<SourceOutcome> => {
      const last = await lastSourceFetch(db, source, city);
      if (last && now.getTime() - last.fetchedAt.getTime() < COOLDOWN[last.status]) {
        return { source, status: "cached" };
      }
      try {
        const events = await fetchers[source](city, from, to);
        if (events === null) return { source, status: "unsupported_city" };
        await upsertMusicEvents(db, events);
        await recordSourceFetch(db, { source, city, status: "ok", fetchedAt: now, eventCount: events.length });
        return { source, status: "fetched", count: events.length };
      } catch (error) {
        if (error instanceof NotConfigured) return { source, status: "not_configured" };
        const blocked = error instanceof RaBlockedError;
        const detail = error instanceof Error ? error.message : String(error);
        logError("music", "music source failed", error, { source, city });
        await recordSourceFetch(db, { source, city, status: blocked ? "blocked" : "error", fetchedAt: now, detail });
        return { source, status: blocked ? "blocked" : "error", detail };
      }
    }),
  );
}

export type SourceStatus = {
  source: Source;
  state: "ok" | "blocked" | "error" | "not_configured" | "unsupported_city" | "never";
  fetchedAt: Date | null;
  eventCount: number | null;
};

// What each show source last did for this city, for the Profile page. Reads the fetch log
// only; it never starts a fetch.
export async function getMusicSourceStatus(db: Db, city: string): Promise<SourceStatus[]> {
  const covered: Record<Source, boolean> = {
    resident_advisor: Boolean(raAreaForCity(city)),
    ticketmaster: Boolean(tmAreaForCity(city)),
  };
  const sources: Source[] = ["resident_advisor", "ticketmaster"];
  return Promise.all(
    sources.map(async (source): Promise<SourceStatus> => {
      if (source === "ticketmaster" && !process.env.TICKETMASTER_API_KEY) {
        return { source, state: "not_configured", fetchedAt: null, eventCount: null };
      }
      if (!covered[source]) return { source, state: "unsupported_city", fetchedAt: null, eventCount: null };
      const last = await lastSourceFetch(db, source, city);
      if (!last) return { source, state: "never", fetchedAt: null, eventCount: null };
      return { source, state: last.status, fetchedAt: last.fetchedAt, eventCount: last.eventCount };
    }),
  );
}
