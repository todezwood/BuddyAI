import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import type { LumaEvent } from "@/lib/luma/mcp";
import type { MusicEvent } from "@/lib/events/types";

// The Luma MCP call, the Spotify/music service and the RA/Ticketmaster pull are replaced with
// fakes. The old tools and find_listings call these same functions, so feeding both the same
// fakes checks that find_listings returns exactly what the old tools did.
const luma = vi.hoisted(() => ({ search: vi.fn() }));
const music = vi.hoisted(() => ({ taste: vi.fn(), artistEvents: vi.fn() }));
const ingest = vi.hoisted(() => ({ refresh: vi.fn() }));
// Feed Sources (SeatGeek, Alamo, venue calendars) are pulled by fakes too; their own tests live in
// feeds/feeds.test.ts.
const feedPull = vi.hoisted(() => vi.fn());

vi.mock("@/lib/luma/mcp", async (actual) => ({
  ...(await actual<typeof import("@/lib/luma/mcp")>()),
  searchLumaEvents: luma.search,
}));
vi.mock("@/lib/music/service", async (actual) => ({
  ...(await actual<typeof import("@/lib/music/service")>()),
  loadMusicTaste: music.taste,
  findArtistEvents: music.artistEvents,
}));
vi.mock("@/lib/events/ingest", async (actual) => ({
  ...(await actual<typeof import("@/lib/events/ingest")>()),
  refreshCityMusicEvents: ingest.refresh,
}));

vi.mock("@/lib/sources/feeds/pull", async (actual) => ({
  ...(await actual<typeof import("@/lib/sources/feeds/pull")>()),
  PULLERS: new Proxy({}, { get: () => feedPull }),
}));

const { LumaNotConnected } = await import("@/lib/luma/mcp");
const { upsertEvents } = await import("@/lib/events/store");
const { chatTools, runTool, TOOLS } = await import("@/lib/chat/tools");
const { shownEventIds } = await import("@/lib/chat/history");
const { findListings, MAX_LISTINGS } = await import("./find");
const { SYSTEM_PROMPT, systemPrompt } = await import("@/lib/chat/engine");
const { coverageMatrix, coverageSummary, interestCoverage } = await import("./coverage");

const lumaEvents: LumaEvent[] = [
  {
    api_id: "evt-1",
    name: "Warehouse Techno",
    url: "https://luma.com/one",
    start_at: "2026-12-12T05:00:00.000Z",
    timezone: "America/Los_Angeles",
    geo_address_info: { short_address: "The Midway", sublocality: "Dogpatch" },
    guest_count: 140,
    ticket_info: { is_free: false, is_sold_out: false, price: { cents: 3000 } },
  },
  {
    api_id: "evt-2",
    name: "Free Techno Picnic",
    url: "https://luma.com/two",
    start_at: "2026-12-13T21:00:00.000Z",
    timezone: "America/Los_Angeles",
    ticket_info: { is_free: true },
  },
];

const raShow: MusicEvent = {
  source: "resident_advisor",
  externalId: "ra:999",
  title: "Charlotte de Witte all night long",
  url: "https://ra.co/events/999",
  startAt: "2026-12-12T06:00:00.000Z",
  endAt: null,
  timezone: "America/Los_Angeles",
  venue: "Public Works",
  neighborhood: null,
  priceCents: 4500,
  soldOut: false,
  coverUrl: null,
  tags: ["techno"],
  lineup: ["Charlotte de Witte"],
};

async function setup() {
  const db = await createTestDb();
  const [alex] = await db.insert(schema.users).values({ email: "alex@example.com", name: "Alex" }).returning();
  return { db, user: { id: alex.id, name: "Alex", city: "San Francisco, CA" } };
}

function parsed(content: string) {
  return JSON.parse(content);
}
function withoutSource<T extends { source?: unknown }>(listing: T) {
  const rest = { ...listing };
  delete rest.source;
  return rest;
}

beforeEach(() => {
  luma.search.mockReset();
  music.taste.mockReset();
  music.artistEvents.mockReset();
  ingest.refresh.mockReset().mockResolvedValue([{ source: "resident_advisor", status: "cached" }]);
  feedPull.mockReset().mockResolvedValue([]);
});

describe("find_listings parity with the original tools", () => {
  it("returns the same Luma events as search_luma_events", async () => {
    const { db, user } = await setup();
    luma.search.mockResolvedValue({ resolvedLocation: "San Francisco, CA", events: lumaEvents });

    const old = parsed((await runTool(db, user, "search_luma_events", { query: "techno" })).content).events;
    // tech: only Luma covers it, so this compares Luma alone.
    const found = parsed((await runTool(db, user, "find_listings", { query: "techno", categories: ["tech"] })).content);

    expect(old).toHaveLength(2);
    expect(found.listings.map(withoutSource)).toEqual(old);
    expect(found.listings.every((l: { source: string }) => l.source === "Luma")).toBe(true);
    expect(luma.search).toHaveBeenLastCalledWith(db, user.id, { query: "techno", location: user.city, after: undefined, before: undefined });
  });

  it("returns the same artist events as find_music_shows", async () => {
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [{ name: "Charlotte de Witte" }] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: raShow, matchedArtists: [{ name: "Charlotte de Witte" }] }],
      sources: [{ source: "resident_advisor", status: "cached" }],
    });

    const old = parsed((await runTool(db, user, "find_music_shows", {})).content);
    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);

    expect(old).toHaveLength(1);
    expect(found.listings.map(withoutSource)).toEqual(old);
    expect(luma.search).not.toHaveBeenCalled();
  });

  it("keeps artist events inside the dates asked for", async () => {
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [{ name: "Charlotte de Witte" }] } });
    const later = { ...raShow, externalId: "ra:1000", startAt: "2026-12-20T06:00:00.000Z" };
    music.artistEvents.mockResolvedValue({
      matches: [later, raShow].map((event) => ({ event, matchedArtists: [{ name: "Charlotte de Witte" }] })),
      sources: [{ source: "resident_advisor", status: "cached" }],
    });

    const all = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(all.listings.map((l: { id: string }) => l.id)).toEqual(["ra:1000", "ra:999"]);
    const weekend = parsed(
      (await runTool(db, user, "find_listings", { by_my_artists: true, after: "2026-12-11T00:00:00-08:00", before: "2026-12-14T23:59:00-08:00" })).content,
    );
    expect(weekend.listings.map((l: { id: string }) => l.id)).toEqual(["ra:999"]);
  });

  it("passes on 'not connected' the way the old tools did, without failing", async () => {
    const { db, user } = await setup();
    luma.search.mockRejectedValue(new LumaNotConnected());
    music.taste.mockResolvedValue({ status: "not_connected" });

    const lumaResult = await runTool(db, user, "find_listings", { query: "techno", categories: ["tech"] });
    expect(lumaResult.isError).toBeFalsy();
    expect(parsed(lumaResult.content).sources).toEqual([
      { source: "Luma", status: "needs_connection", note: expect.stringContaining("Profile → Sources") },
    ]);

    const artists = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(artists.sources[0]).toMatchObject({ source: "Spotify", status: "needs_connection" });
  });
});

describe("find_listings by my artists, with SeatGeek", () => {
  const charlotte = { spotifyId: "sp-charlotte", name: "Charlotte de Witte", imageUrl: null, genres: [], weight: 1, sources: [] };
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const seatgeekRow = (id: string, overrides: Partial<MusicEvent>): MusicEvent => ({
    ...raShow,
    source: "seatgeek",
    externalId: `seatgeek:${id}`,
    url: `https://seatgeek.com/e/${id}`,
    title: `SeatGeek ${id}`,
    tags: ["concert", "music"],
    ...overrides,
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("adds SeatGeek concerts by the user's artists, and never a game or play", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({ matches: [], sources: [{ source: "resident_advisor", status: "cached" }] });
    feedPull.mockResolvedValue([
      seatgeekRow("1", { startAt: inDays(20), lineup: ["Charlotte de Witte"] }),
      seatgeekRow("2", { startAt: inDays(5), lineup: ["Charlotte de Witte"], tags: ["sports", "nba"] }),
      seatgeekRow("3", { startAt: inDays(6), lineup: ["Someone Else"] }),
    ]);

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id)).toEqual(["seatgeek:1"]);
    expect(found.listings[0]).toMatchObject({ source: "SeatGeek", artists: ["Charlotte de Witte"] });
    expect(found.sources).toContainEqual(expect.objectContaining({ source: "SeatGeek", status: "ready" }));
  });

  it("says SeatGeek was checked when none of the user's artists are on it", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: raShow, matchedArtists: [charlotte], score: 1 }],
      sources: [{ source: "resident_advisor", status: "cached" }],
    });
    feedPull.mockResolvedValue([seatgeekRow("3", { startAt: inDays(6), lineup: ["Someone Else"] })]);

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id)).toEqual(["ra:999"]);
    expect(found.sources).toContainEqual(expect.objectContaining({ source: "SeatGeek", status: "no_results", note: expect.stringContaining(`Checked SeatGeek's listings for ${user.city}`) }));
  });

  it("doesn't say SeatGeek has nothing while its listings are still loading", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({ matches: [], sources: [{ source: "resident_advisor", status: "cached" }] });
    // Slower than the 6s inline wait, quicker than the 10s SeatGeek timeout.
    let done!: () => void;
    const finished = new Promise<void>((resolve) => (done = resolve));
    feedPull.mockImplementation(() => new Promise((resolve) => setTimeout(() => (resolve([]), done()), 7_000)));

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    const seatgeek = found.sources.find((s: { source: string }) => s.source === "SeatGeek");
    expect(seatgeek.note).toContain("Still loading");
    expect(seatgeek.note).not.toContain("no concerts");
    await finished;
  }, 15_000);

  it("keeps one copy of a show Ticketmaster and SeatGeek both list", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await setup();
    const start = inDays(10);
    const tm: MusicEvent = { ...raShow, source: "ticketmaster", externalId: "tm:1", startAt: start };
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: tm, matchedArtists: [charlotte], score: 1 }],
      sources: [{ source: "ticketmaster", status: "cached" }],
    });
    feedPull.mockResolvedValue([seatgeekRow("9", { startAt: start, lineup: ["Charlotte de Witte"] })]);

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id)).toEqual(["tm:1"]);
  });

  it("keeps RA and Ticketmaster artist results when SeatGeek fails", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: raShow, matchedArtists: [charlotte], score: 1 }],
      sources: [{ source: "resident_advisor", status: "cached" }],
    });
    // A broken database read on SeatGeek's side, not a pull failure (those come back as a status).
    const store = await import("@/lib/events/store");
    const spy = vi.spyOn(store, "getUpcomingEvents").mockRejectedValueOnce(new Error("db down"));

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id)).toEqual(["ra:999"]);
    expect(found.sources).toContainEqual(expect.objectContaining({ source: "SeatGeek", status: "error" }));
    spy.mockRestore();
  });

  it("leaves artist results as they were without a SeatGeek key", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "");
    const { db, user } = await setup();
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: raShow, matchedArtists: [charlotte], score: 1 }],
      sources: [{ source: "resident_advisor", status: "cached" }],
    });
    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id)).toEqual(["ra:999"]);
    expect(feedPull).not.toHaveBeenCalled();
  });
});

describe("findListings", () => {
  it("searches cached RA events by keyword alongside Luma", async () => {
    const { db, user } = await setup();
    await upsertEvents(db, [raShow]);
    luma.search.mockRejectedValue(new LumaNotConnected());

    const result = await findListings({ db, user, now: new Date("2026-12-06T00:00:00Z") }, { query: "techno" });
    expect(result.listings.map((l) => l.id)).toEqual(["ra:999"]);
    expect(result.reports).toContainEqual(expect.objectContaining({ source: "luma", status: "needs_connection" }));
  });

  it("never returns cached Bay Area events for a city RA and Ticketmaster don't cover", async () => {
    const { db, user } = await setup();
    await upsertEvents(db, [raShow]);
    luma.search.mockResolvedValue({ resolvedLocation: "New York, NY", events: [] });

    const result = await findListings({ db, user, now: new Date("2026-12-06T00:00:00Z") }, { query: "techno", location: "New York" });
    expect(result.listings).toEqual([]);
    expect(ingest.refresh).not.toHaveBeenCalled();
    expect(result.reports).toContainEqual({ source: "resident_advisor", status: "unsupported_city" });
  });

  it("pulls RA under the user's own city, whatever spelling the model passes", async () => {
    const { db, user } = await setup();
    luma.search.mockResolvedValue({ resolvedLocation: "Oakland, CA", events: [] });
    await findListings({ db, user, now: new Date("2026-12-06T00:00:00Z") }, { query: "techno", location: "oakland" });
    expect(ingest.refresh).toHaveBeenCalledTimes(1);
    expect(ingest.refresh).toHaveBeenCalledWith(db, user.city);
  });

  it("keeps the place Luma resolved, and hides statuses the user can't act on", async () => {
    const { db, user } = await setup();
    luma.search.mockResolvedValue({ resolvedLocation: "San Francisco, CA", events: lumaEvents });
    ingest.refresh.mockResolvedValue([
      { source: "resident_advisor", status: "cached" },
      { source: "ticketmaster", status: "not_configured" },
    ]);
    const found = parsed((await runTool(db, user, "find_listings", { query: "techno" })).content);
    expect(found.sources).toEqual([
      { source: "Luma", status: "ready", location: "San Francisco, CA" },
      { source: "Resident Advisor", status: "ready" },
    ]);
  });

  it("keeps answering when one source throws and another hangs", async () => {
    const { db, user } = await setup();
    const listing = (id: string) => ({ id, source: "x", title: id, when: "Sat", where: null, price: null });
    const result = await findListings(
      { db, user },
      { query: "anything" },
      {
        timeoutMs: 50,
        adapters: [
          { id: "broken", sources: ["luma"], run: async () => { throw new Error("boom"); } },
          { id: "stuck", sources: ["ticketmaster"], run: () => new Promise(() => {}) },
          { id: "fine", sources: ["resident_advisor"], run: async () => ({ listings: [listing("a"), listing("b")], reports: [] }) },
        ],
      },
    );
    expect(result.listings.map((l) => l.id)).toEqual(["a", "b"]);
    expect(result.reports).toEqual([
      { source: "luma", status: "error", note: expect.any(String) },
      { source: "ticketmaster", status: "error", note: expect.any(String) },
    ]);
  });

  it("interleaves sources, drops duplicates and caps the total", async () => {
    const { db, user } = await setup();
    const many = (prefix: string) =>
      Array.from({ length: 20 }, (_, i) => ({ id: `${prefix}${i}`, source: prefix, title: "t", when: "w", where: null, price: null }));
    const result = await findListings(
      { db, user },
      { query: "x" },
      {
        adapters: [
          { id: "one", sources: ["luma"], run: async () => ({ listings: many("a"), reports: [] }) },
          { id: "two", sources: ["resident_advisor"], run: async () => ({ listings: [many("b")[0], many("a")[0]], reports: [] }) },
        ],
      },
    );
    expect(result.listings).toHaveLength(MAX_LISTINGS);
    expect(result.listings.slice(0, 3).map((l) => l.id)).toEqual(["a0", "b0", "a1"]);
    expect(new Set(result.listings.map((l) => l.id)).size).toBe(MAX_LISTINGS);
  });

  it("routes by category and names categories nothing covers yet", async () => {
    const { db, user } = await setup();
    const travel = await findListings({ db, user }, { query: "weekend trip", categories: ["travel"] });
    expect(travel).toEqual({ listings: [], reports: [], gaps: ["travel"] });
    expect(luma.search).not.toHaveBeenCalled();
    expect(ingest.refresh).not.toHaveBeenCalled();
  });
});

// JamBase lists many of the same shows as RA and SeatGeek.
describe("JamBase in find_listings", () => {
  const jambaseRow = (id: string, overrides: Partial<MusicEvent> = {}): MusicEvent => ({
    ...raShow,
    source: "jambase",
    externalId: `jambase:${id}`,
    title: "Charlotte de Witte",
    url: `https://link.dice.fm/${id}`,
    priceCents: null,
    tags: ["concert", "music", "techno"],
    ...overrides,
  });
  const inDays = (n: number, hours = 0) => new Date(Date.now() + n * 86_400_000 + hours * 3_600_000).toISOString();
  const charlotte = { spotifyId: "sp1", name: "Charlotte de Witte", weight: 1, sources: ["followed" as const], genres: [] };

  beforeEach(() => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "");
    vi.stubEnv("JAMBASE_API_KEY", "jbd_test_abcdefghijkl");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("shows another Source's listing for the same show, once, and says where tickets are only as data", async () => {
    const { db, user } = await setup();
    luma.search.mockResolvedValue({ resolvedLocation: null, events: [] });
    // Same local evening, half an hour apart: doors on one, showtime on the other.
    const noon = new Date(inDays(10));
    noon.setUTCHours(20, 0, 0, 0);
    const later = new Date(noon.getTime() + 1_800_000).toISOString();
    await upsertEvents(db, [{ ...raShow, startAt: noon.toISOString() }]);
    feedPull.mockResolvedValue([jambaseRow("1", { startAt: later }), jambaseRow("2", { startAt: inDays(20), lineup: ["Someone Else"], title: "Someone Else techno" })]);

    const found = parsed((await runTool(db, user, "find_listings", { query: "techno" })).content);
    expect(found.listings.map((l: { id: string }) => l.id).sort()).toEqual(["jambase:2", "ra:999"]);
    expect(found.listings.find((l: { id: string }) => l.id === "jambase:2")).toMatchObject({ source: "JamBase", tickets_at: "DICE" });
    expect(JSON.stringify(found)).not.toContain('"show"');
  });

  it("adds shows by the user's artists, without repeating RA's", async () => {
    const { db, user } = await setup();
    const start = new Date(inDays(10));
    start.setUTCHours(20, 0, 0, 0);
    music.taste.mockResolvedValue({ status: "ok", taste: { artists: [charlotte] } });
    music.artistEvents.mockResolvedValue({
      matches: [{ event: { ...raShow, startAt: start.toISOString() }, matchedArtists: [charlotte], score: 1 }],
      sources: [{ source: "resident_advisor", status: "cached" }],
    });
    feedPull.mockResolvedValue([jambaseRow("1", { startAt: new Date(start.getTime() + 1_800_000).toISOString() }), jambaseRow("2", { startAt: inDays(20) })]);

    const found = parsed((await runTool(db, user, "find_listings", { by_my_artists: true })).content);
    expect(found.listings.map((l: { id: string }) => l.id).sort()).toEqual(["jambase:2", "ra:999"]);
  });

  it("won't show a card for a show that was taken down", async () => {
    const { db, user } = await setup();
    await upsertEvents(db, [jambaseRow("1", { tags: ["concert", "unavailable"] }), jambaseRow("2")]);
    process.env.SOURCES_V2 = "1";
    const outcome = await runTool(db, user, "show_listing_cards", { listing_ids: ["jambase:1", "jambase:2"] });
    delete process.env.SOURCES_V2;
    expect(outcome.cards?.map((c) => c.id)).toEqual(["jambase:2"]);
  });

  it("tells Buddy to talk about events, not sources, only with SOURCES_V2 on", () => {
    expect(systemPrompt()).toBe(SYSTEM_PROMPT);
    process.env.SOURCES_V2 = "1";
    expect(systemPrompt()).toContain("one search of your own");
    expect(systemPrompt()).toContain("Only if they ask where something came from");
    delete process.env.SOURCES_V2;
  });
});

describe("coverage", () => {
  it("matches San Francisco's numbers (Ticketmaster off)", () => {
    const rows = coverageMatrix("San Francisco, CA", { isWorking: (s) => s.id !== "ticketmaster" });
    // Full: music, nightlife, tech, community, sports (SeatGeek), film (Alamo). Only travel has nothing.
    expect(coverageSummary(rows)).toEqual({ total: 14, covered: 6, touched: 13 });
    expect(rows.find((r) => r.category === "travel")).toEqual({ category: "travel", full: [], partial: [] });
  });

  it("weights interests by level", () => {
    const rows = coverageMatrix("San Francisco, CA");
    expect(interestCoverage([{ category: "music", level: "high" }, { category: "travel", level: "low" }], rows)).toBe(0.75);
    expect(interestCoverage([], rows)).toBeNull();
  });
});

describe("SOURCES_V2 flag", () => {
  const original = process.env.SOURCES_V2;
  beforeEach(() => {
    delete process.env.SOURCES_V2;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.SOURCES_V2;
    else process.env.SOURCES_V2 = original;
  });

  it("sends exactly today's tools when off", () => {
    expect(chatTools()).toBe(TOOLS);
  });

  it("swaps only the discovery and card tools when on", () => {
    process.env.SOURCES_V2 = "1";
    const names = chatTools().map((t) => t.name);
    expect(names).toContain("find_listings");
    expect(names).toContain("show_listing_cards");
    expect(names).not.toContain("search_luma_events");
    expect(names).not.toContain("find_music_shows");
    expect(names).not.toContain("show_event_cards");
    const others = (list: { name: string }[]) =>
      list.map((t) => t.name).filter((n) => !["search_luma_events", "find_music_shows", "show_event_cards", "find_listings", "show_listing_cards", "find_places"].includes(n));
    expect(others(chatTools())).toEqual(others(TOOLS));
  });

  it("keeps the system prompt byte-for-byte when off and names the new tools when on", () => {
    expect(systemPrompt()).toBe(SYSTEM_PROMPT);
    process.env.SOURCES_V2 = "1";
    const prompt = systemPrompt();
    expect(prompt).toContain("find_listings");
    expect(prompt).toContain("show_listing_cards");
    expect(prompt).not.toMatch(/search_luma_events|find_music_shows|show_event_cards/);
    const tools = chatTools().map((t) => t.name);
    for (const name of prompt.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) {
      if (name.includes("_") && /^(find|show|get|make|send|respond|check|search)_/.test(name)) expect(tools).toContain(name);
    }
  });

  it("shows cards from either card tool in the history", () => {
    const messages: BetaMessageParam[] = [
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "show_listing_cards", input: { listing_ids: ["luma:evt-1"] } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: JSON.stringify({ shown: ["luma:evt-1"] }) }] },
      { role: "assistant", content: [{ type: "tool_use", id: "t2", name: "show_event_cards", input: { event_ids: ["ra:999"] } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: JSON.stringify({ shown: ["ra:999"] }) }] },
    ];
    expect(shownEventIds(messages)).toEqual(["luma:evt-1", "ra:999"]);
  });

  it("shows listing cards through the same lookup as event cards", async () => {
    const { db, user } = await setup();
    await upsertEvents(db, [raShow]);
    const result = await runTool(db, user, "show_listing_cards", { listing_ids: ["ra:999", "nope"] });
    expect(parsed(result.content)).toEqual({ shown: ["ra:999"], skipped: ["nope"] });
    expect(result.cards?.[0]).toMatchObject({ id: "ra:999", title: raShow.title });
  });
});
