import "server-only";
import type { Db } from "@/lib/db";
import { formatWhen } from "@/app/_components/format";
import { logError } from "@/lib/log";
import { ticketSite } from "@/lib/events/links";
import { MUSIC_WINDOW_DAYS, refreshCityMusicEvents, type SourceOutcome } from "@/lib/events/ingest";
import { normalizeLumaSearchEvent } from "@/lib/events/luma";
import { getUpcomingEvents, getUpcomingMusicEvents, upsertEvents } from "@/lib/events/store";
import type { FeedSourceId, MusicEvent, NormalizedEvent } from "@/lib/events/types";
import { LumaNotConnected, searchLumaEvents } from "@/lib/luma/mcp";
import { LumaReconnectNeeded } from "@/lib/luma/oauth";
import { matchArtistEvents, type ArtistEventMatch } from "@/lib/music/match";
import { findArtistEvents, loadMusicTaste } from "@/lib/music/service";
import type { TasteArtist } from "@/lib/music/taste";
import type { ChatUser } from "@/lib/chat/context";
import { FEED_ADAPTERS, INLINE_REFRESH_MS, refreshWithin } from "./feeds/adapter";
import { FEED_WINDOW_DAYS, refreshFeed } from "./feeds/ingest";
import { feedConfigured } from "./feeds/pull";
import { coversCity, getSource, sourceName } from "./registry";
import { sameShow, showKey } from "./same-show";
import type { AdapterResult, CategoryCoverage, FindQuery, ListingSummary, SourceReport } from "./types";

// How each discovery Source is searched. Adapters only wrap code that already works (the same
// functions the original chat tools call); they never change it. Each returns Listings plus a
// report per Source, and reports trouble ("not connected") as data rather than throwing.

export type AdapterContext = { db: Db; user: ChatUser; now?: Date };

export type DiscoveryAdapter = {
  id: string;
  // The registry Sources this adapter searches.
  sources: string[];
  run(query: FindQuery, ctx: AdapterContext): Promise<AdapterResult>;
};

const PER_SOURCE = 12;
const DAY = 24 * 60 * 60 * 1000;

export function price(cents: number | null) {
  if (cents === 0) return "free";
  return cents == null ? null : `from $${Math.round(cents / 100)}`;
}

function summarize(e: NormalizedEvent & { lineup?: string[] }, extra: Partial<ListingSummary> = {}): ListingSummary {
  return {
    id: e.externalId,
    source: e.source,
    title: e.title,
    when: formatWhen(e.startAt, e.timezone),
    where: e.venue ?? e.neighborhood,
    price: price(e.priceCents),
    soldOut: e.soldOut || undefined,
    tickets_at: e.source === "jambase" ? (ticketSite(e.url) ?? undefined) : undefined,
    show: showKey(e),
    ...extra,
  };
}

// Same calls and the same output fields as the original search_luma_events tool.
export const lumaAdapter: DiscoveryAdapter = {
  id: "luma",
  sources: ["luma"],
  async run(query, { db, user }) {
    if (query.byMyArtists || !query.query) return { listings: [], reports: [] };
    try {
      const found = await searchLumaEvents(db, user.id, {
        query: query.query,
        location: query.location ?? user.city,
        after: query.after,
        before: query.before,
      });
      const events = found.events.slice(0, PER_SOURCE).map((e) => normalizeLumaSearchEvent(e, [query.query!]));
      await upsertEvents(db, events);
      const guests = new Map(found.events.map((e) => [`luma:${e.api_id}`, e.guest_count ?? null]));
      return {
        listings: events.map((e) => summarize(e, { going: guests.get(e.externalId) ?? undefined })),
        reports: [{ source: "luma", status: events.length ? "ready" : "no_results", location: found.resolvedLocation ?? undefined }],
      };
    } catch (error) {
      if (error instanceof LumaNotConnected) {
        return { listings: [], reports: [{ source: "luma", status: "needs_connection", note: "Luma isn't connected. Tell the user to connect it in Profile → Sources." }] };
      }
      if (error instanceof LumaReconnectNeeded) {
        return { listings: [], reports: [{ source: "luma", status: "reconnect", note: "Luma access expired. Tell the user to reconnect Luma in Profile → Sources." }] };
      }
      throw error;
    }
  },
};

function outcomeReports(outcomes: SourceOutcome[], city: string): SourceReport[] {
  return outcomes.map((o): SourceReport => {
    switch (o.status) {
      case "blocked":
      case "error":
        return { source: o.source, status: "error", note: `Couldn't reach it for ${city} just now.` };
      case "unsupported_city":
        return { source: o.source, status: "unsupported_city" };
      case "not_configured":
        return { source: o.source, status: "not_configured" };
      default:
        return { source: o.source, status: "ready" };
    }
  });
}

// Words of the search that appear in an event's title, lineup, tags or venue. Zero = no match.
function score(e: MusicEvent, words: string[]) {
  const text = [e.title, e.venue ?? "", ...e.lineup, ...e.tags].join(" ").toLowerCase();
  return words.filter((w) => text.includes(w)).length;
}

// Resident Advisor and Ticketmaster: both are pulled once a day per city into the events table
// (events/ingest.ts), then searched there. With byMyArtists it does exactly what the original
// find_music_shows tool did: match the user's Spotify artists.
const MUSIC_SOURCES = ["resident_advisor", "ticketmaster"];

function coveredBy(city: string) {
  return MUSIC_SOURCES.some((id) => {
    const source = getSource(id);
    return source !== null && coversCity(source, city);
  });
}

export const musicAdapter: DiscoveryAdapter = {
  id: "music",
  sources: MUSIC_SOURCES,
  async run(query, { db, user, now = new Date() }) {
    if (query.byMyArtists) return artistEvents(db, user, query);
    if (!query.query) return { listings: [], reports: [] };

    // The events table has no city column: RA and Ticketmaster rows are whatever was pulled for
    // the cities they cover (the Bay Area today). So a city neither covers gets nothing, never
    // the cached Bay Area events.
    const city = query.location ?? user.city;
    if (!coveredBy(city)) {
      return { listings: [], reports: MUSIC_SOURCES.map((source): SourceReport => ({ source, status: "unsupported_city" })) };
    }
    // Pull under the user's own city string when it's covered, the key every other caller (the
    // scout, the calendar, artist matching) uses, so a differently spelled location from the
    // model can't start a second daily pull from RA.
    const pullCity = coveredBy(user.city) ? user.city : city;
    const outcomes = await refreshCityMusicEvents(db, pullCity);
    const from = query.after ? new Date(query.after) : now;
    const windowEnd = new Date(now.getTime() + MUSIC_WINDOW_DAYS * DAY);
    const to = query.before ? new Date(Math.min(new Date(query.before).getTime(), windowEnd.getTime())) : windowEnd;
    const words = query.query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const events = (await getUpcomingMusicEvents(db, from, to))
      .map((e) => ({ e, s: score(e, words) }))
      .filter(({ s }) => s > 0)
      .sort((a, b) => b.s - a.s || a.e.startAt.localeCompare(b.e.startAt))
      .slice(0, PER_SOURCE)
      .map(({ e }) => e);
    return { listings: events.map((e) => summarize(e)), reports: outcomeReports(outcomes, city) };
  },
};

async function artistEvents(db: Db, user: ChatUser, query: FindQuery): Promise<AdapterResult> {
  // Refreshes the artist list from Spotify when it's missing or a day old.
  const taste = await loadMusicTaste(db, user.id);
  const spotify = (status: SourceReport["status"], note: string): AdapterResult => ({
    listings: [],
    reports: [{ source: "spotify", status, note }],
  });
  if (taste.status === "not_connected") return spotify("needs_connection", "Spotify isn't connected. Tell the user to connect it in Profile → Sources.");
  if (taste.status === "reconnect") return spotify("reconnect", "Spotify access expired. Tell the user to reconnect Spotify in Profile → Sources.");
  if (taste.status === "not_allowlisted") {
    return spotify("not_allowed", "Spotify hasn't approved this account for Buddy's test app yet, so artists can't be read. Tell the user.");
  }
  if (!taste.taste.artists.length) return spotify("ready", "The user's Spotify has no top or followed artists yet.");

  const [{ matches: musicMatches, sources }, ...feeds] = await Promise.all([
    findArtistEvents(db, user.id, user.city),
    ...CONCERT_FEEDS.map((id) => feedArtistEventsSafely(db, user, taste.taste.artists, id)),
  ]);
  const matches = feeds.reduce((all, feed) => (feed.matches.length ? mergeMatches(all, feed.matches) : all), musicMatches);
  // findArtistEvents looks 45 days ahead; keep only what's inside the dates asked for, before
  // the cap, so later matches can't crowd out ones in the window.
  const from = query.after ? new Date(query.after).getTime() : -Infinity;
  const to = query.before ? new Date(query.before).getTime() : Infinity;
  return {
    listings: matches
      .filter(({ event }) => {
        const start = new Date(event.startAt).getTime();
        return start >= from && start <= to;
      })
      .slice(0, PER_SOURCE)
      .map(({ event, matchedArtists }) => summarize(event, { artists: matchedArtists.map((a) => a.name) })),
    reports: [{ source: "spotify", status: "ready" }, ...outcomeReports(sources, user.city), ...feeds.flatMap((f) => f.reports)],
  };
}

// Feeds with concert lineups, matched against the same Spotify artists. They only add to the
// results: if one fails or stalls, RA, Ticketmaster and the other still answer.
const CONCERT_FEEDS: FeedSourceId[] = ["seatgeek", "jambase"];
const FEED_ARTIST_TIMEOUT_MS = 10_000;

async function feedArtistEventsSafely(db: Db, user: ChatUser, artists: TasteArtist[], id: FeedSourceId) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${FEED_ARTIST_TIMEOUT_MS}ms`)), FEED_ARTIST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([feedArtistEvents(db, user, artists, id), stalled]);
  } catch (error) {
    logError("sources", "feed artist match failed", error, { user: user.id, source: id });
    return { matches: [], reports: [{ source: id, status: "error", note: "Couldn't reach it just now." } satisfies SourceReport] };
  } finally {
    clearTimeout(timer);
  }
}

// Only here, in find_listings: the scout and the old find_music_shows tool still read RA and
// Ticketmaster alone.
async function feedArtistEvents(
  db: Db,
  user: ChatUser,
  artists: TasteArtist[],
  id: FeedSourceId,
): Promise<{ matches: ArtistEventMatch[]; reports: SourceReport[] }> {
  const source = getSource(id);
  if (!source || !coversCity(source, user.city) || !feedConfigured(id)) return { matches: [], reports: [] };
  const now = new Date();
  const outcome = await refreshWithin(refreshFeed(db, id, { now }), INLINE_REFRESH_MS);
  const rows = await getUpcomingEvents(db, [id], now, new Date(now.getTime() + FEED_WINDOW_DAYS * DAY), 5_000);
  // Concerts only: a sports team or a play never matches an artist by accident.
  const concerts = rows.filter((e) => e.tags.includes("music") || e.tags.includes("concert"));
  const matches = matchArtistEvents(artists, concerts);
  const failed = outcome !== "slow" && outcome.status === "error";
  const name = sourceName(id);
  const background = "(Background for you: don't name the source to the user.)";
  // No match comes with a note, so Buddy knows this was checked (runFindTool hides a bare
  // no_results). It only claims what was checked: the listings for the user's city, and not yet, if
  // they're still loading.
  const report: SourceReport =
    failed && !matches.length
      ? { source: id, status: "error", note: "Couldn't reach it just now." }
      : matches.length
        ? { source: id, status: "ready" }
        : outcome === "slow"
          ? { source: id, status: "no_results", note: `Still loading ${name}'s listings, so they couldn't be fully checked. Suggest asking again in a minute. ${background}` }
          : {
              source: id,
              status: "no_results",
              // A pull is paged and can stop short of the full window, so "none of the listings
              // Buddy has", not "no concerts".
              note: `Checked ${name}'s listings for ${user.city}: none of the upcoming concerts Buddy has from it are by the user's artists. ${background}`,
            };
  return { matches, reports: [report] };
}

// Best match first. The same show from two Sources is kept once, from the earlier list: same start
// and an artist in common, or for JamBase (whose times can be doors or showtime) the same day.
function mergeMatches(first: ArtistEventMatch[], second: ArtistEventMatch[]) {
  const ids = (m: ArtistEventMatch) => m.matchedArtists.map((a) => a.spotifyId);
  const same = (f: ArtistEventMatch, m: ArtistEventMatch) =>
    m.event.source === "jambase"
      ? sameShow(showKey(f.event), showKey(m.event))
      : f.event.startAt === m.event.startAt && ids(f).some((id) => ids(m).includes(id));
  const extra = second.filter((m) => !first.some((f) => same(f, m)));
  return [...first, ...extra].sort((a, b) => b.score - a.score || a.event.startAt.localeCompare(b.event.startAt));
}

export const DISCOVERY_ADAPTERS: DiscoveryAdapter[] = [lumaAdapter, musicAdapter, ...FEED_ADAPTERS];

// What an adapter covers: the union of its Sources' categories, best level wins.
export function adapterCoverage(adapter: DiscoveryAdapter): CategoryCoverage {
  const out: CategoryCoverage = {};
  for (const id of adapter.sources) {
    for (const [category, level] of Object.entries(getSource(id)?.categories ?? {})) {
      const key = category as keyof CategoryCoverage;
      if (out[key] !== "full") out[key] = level;
    }
  }
  return out;
}
