import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { getUpcomingMusicEvents, upsertEvents } from "@/lib/events/store";
import type { FeedSourceId } from "@/lib/events/types";
import { redactSecrets } from "@/lib/log";
import { feedAdapter } from "./adapter";
import { normalizeAlamoSchedule, type AlamoSchedule } from "./alamo";
import type { FeedEvent } from "./common";
import { fetchJson } from "./http";
import { refreshFeed } from "./ingest";
import { normalizeLocalistEvent, type LocalistEvent } from "./localist";
import { FeedNotConfigured, PULLERS, type Puller } from "./pull";
import { rankEvents } from "./search";
import { fetchSeatGeekEvents, normalizeSeatGeekEvent, performerImage } from "./seatgeek";
import { FEED_SOURCES } from "./sources";
import { cleanText, labelTags, parsePriceCents, safeUrl } from "./text";
import { fetchTribeEvents, normalizeTribeEvent, type TribeEvent } from "./tribe";

// All fixtures are made up, in the shapes the live APIs returned on 2026-12-06. No test touches
// the network.

// Any real network call from these tests is a bug: fail it loudly.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network call in a test");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const NOW = new Date("2026-12-07T18:00:00.000Z"); // Mon Dec 7, 10am in San Francisco
const WINDOW = { from: NOW, to: new Date(NOW.getTime() + 45 * 86_400_000) };
const user = (id: string) => ({ id, name: "Alex", city: "San Francisco, CA" });

function event(source: FeedSourceId, id: string, overrides: Partial<FeedEvent> = {}): FeedEvent {
  return {
    source,
    externalId: `${source}:${id}`,
    title: `Event ${id}`,
    url: `https://example.com/${id}`,
    startAt: "2026-12-12T03:00:00.000Z",
    endAt: null,
    timezone: "America/Los_Angeles",
    venue: null,
    neighborhood: null,
    priceCents: null,
    soldOut: false,
    coverUrl: null,
    tags: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

describe("text from outside Sources", () => {
  it("decodes, flattens and caps titles", () => {
    expect(cleanText("Rock &#038; Roll &#8211; <b>Live</b>\n Night", 200)).toBe("Rock & Roll – Live Night");
    expect(cleanText("x".repeat(300), 10)).toHaveLength(10);
    expect(cleanText("   ", 10)).toBeNull();
    expect(cleanText(42, 10)).toBeNull();
  });

  it("keeps only http(s) links", () => {
    expect(safeUrl("https://ok.example/a")).toBe("https://ok.example/a");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("data:text/html,hi")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
  });

  it("reads prices", () => {
    expect(parsePriceCents("Free")).toBe(0);
    expect(parsePriceCents("$85")).toBe(8500);
    expect(parsePriceCents("$20 – $40")).toBe(2000);
    expect(parsePriceCents("$1,000 – $2,000")).toBe(100000);
    expect(parsePriceCents("$12.50")).toBe(1250);
    expect(parsePriceCents("Price Varies")).toBeNull();
    expect(parsePriceCents("")).toBeNull();
  });

  it("adds the category a label belongs to, without false matches", () => {
    expect(labelTags(["nba", "basketball"])).toEqual(expect.arrayContaining(["nba", "basketball", "sports"]));
    expect(labelTags(["Culinary"])).toContain("food");
    expect(labelTags(["first-run"])).not.toContain("fitness");
    expect(labelTags(["Influenza Update"])).not.toContain("sports");
    expect(labelTags(["Conflict Resolution"])).not.toContain("sports");
    expect(labelTags(["Hebrew Class"])).not.toContain("drinks");
    expect(labelTags(["Hebrew Class"])).toContain("learning");
    expect(labelTags(["Parkinson's Research"])).not.toContain("outdoors");
    expect(labelTags(["Marketing Workshop"])).not.toContain("food");
    expect(labelTags(["Facebook Live"])).not.toContain("learning");
  });

  it("searches whole words only", () => {
    const heart = event("ucsf", "1", { title: "Advances in Heart Disease", tags: ["talk"] });
    const filmRow = event("alamo_new_mission", "2", { title: "Paper Tiger", tags: ["film", "first-run"] });
    const gallery = event("fort_mason", "3", { title: "Winter Gallery Night", tags: ["arts"] });
    expect(rankEvents([heart, filmRow, gallery], "art").map((l) => l.id)).toEqual(["fort_mason:3"]);
    expect(rankEvents([heart, filmRow, gallery], "run")).toEqual([]);
    expect(rankEvents([filmRow], "films").map((l) => l.id)).toEqual(["alamo_new_mission:2"]);
    const spidey = event("alamo_new_mission", "4", { title: "Spider-Man: Beyond", tags: ["film"] });
    const talk = event("ucsf", "5", { title: "A conversation with Conan O'Brien", tags: ["talk"] });
    expect(rankEvents([spidey, talk], "spider-man").map((l) => l.id)).toEqual(["alamo_new_mission:4"]);
    expect(rankEvents([spidey, talk], "O'Brien").map((l) => l.id)).toEqual(["ucsf:5"]);
    expect(rankEvents([filmRow, heart], "first-run").map((l) => l.id)).toEqual(["alamo_new_mission:2"]);
  });
});

describe("The Events Calendar (venue sites)", () => {
  const feed = { source: "fort_mason" as const, baseUrl: "https://fortmason.org", timeZone: "America/Los_Angeles", tags: [], venue: "Fort Mason Center" };
  const base: TribeEvent = {
    id: 101,
    title: "Greens Restaurant &amp; Holiday Take-Out",
    url: "https://fortmason.org/event/greens/2026-12-11/",
    status: "publish",
    all_day: false,
    start_date: "2026-12-11 11:30:00",
    utc_start_date: "2026-12-11 11:30:00",
    timezone: "UTC+0",
    cost: "Price Varies",
    venue: [],
    categories: [{ name: "Culinary" }],
  };

  it("reads a bare-offset zone's times as local time", () => {
    const e = normalizeTribeEvent(feed, base)!;
    expect(e.startAt).toBe("2026-12-11T19:30:00.000Z"); // 11:30am Pacific
    expect(e.title).toBe("Greens Restaurant & Holiday Take-Out");
    expect(e.venue).toBe("Fort Mason Center");
    expect(e.tags).toContain("food");
    expect(e.externalId).toBe("fort_mason:101");
  });

  it("trusts the UTC time when the zone is real", () => {
    const e = normalizeTribeEvent(feed, { ...base, timezone: "America/Los_Angeles", start_date: "2026-12-11 17:00:00", utc_start_date: "2026-12-12 01:00:00" })!;
    expect(e.startAt).toBe("2026-12-12T01:00:00.000Z");
  });

  it("marks all-day listings and skips hidden or unsafe ones", () => {
    const allDay = normalizeTribeEvent(feed, { ...base, all_day: true, start_date: "2026-12-11 00:00:00" })!;
    expect(allDay.tags).toContain("all day");
    expect(rankEvents([allDay], "")[0].when).toBe("Friday, December 11 (all day)");
    expect(normalizeTribeEvent(feed, { ...base, hide_from_listings: true })).toBeNull();
    expect(normalizeTribeEvent(feed, { ...base, status: "draft" })).toBeNull();
    expect(normalizeTribeEvent(feed, { ...base, url: "javascript:alert(1)" })).toBeNull();
  });

  it("drops an event with an impossible date instead of failing", () => {
    expect(normalizeTribeEvent(feed, { ...base, timezone: "America/Los_Angeles", utc_start_date: "2026-12-11 99:99:99" })).toBeNull();
  });

  it("keeps the rest of a pull when one entry is broken", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      void url;
      return jsonResponse({ events: [{ ...base, timezone: "America/Los_Angeles", utc_start_date: "2026-12-11 99:99:99" }, base], total_pages: 1 });
    });
    const events = await fetchTribeEvents(feed, WINDOW, fetchImpl);
    expect(events.map((e) => e.externalId)).toEqual(["fort_mason:101"]);
  });
});

describe("Localist (campus calendars)", () => {
  const feed = { source: "ucsf" as const, baseUrl: "https://calendar.ucsf.edu", timeZone: "America/Los_Angeles", tags: ["talk"], audiences: ["Local Community"] };
  const instance = (id: number, start: string) => ({ event_instance: { id, start, end: null, all_day: false } });
  const base: LocalistEvent = {
    id: 9,
    title: "Memory and Aging Lecture",
    localist_url: "https://calendar.ucsf.edu/event/memory",
    location_name: "Sandler Neurosciences Center",
    experience: "inperson",
    free: true,
    filters: { event_types: [{ name: "Research & Academia" }], event_audience: [{ name: "Local Community" }] },
    event_instances: [instance(1, "2026-12-10T17:00:00-08:00"), instance(2, "2027-03-01T17:00:00-08:00")],
  };

  it("keeps public, in-person instances inside the window", () => {
    const events = normalizeLocalistEvent(feed, base, WINDOW);
    expect(events.map((e) => e.externalId)).toEqual(["ucsf:1"]);
    expect(events[0]).toMatchObject({ startAt: "2026-12-11T01:00:00.000Z", priceCents: 0, venue: "Sandler Neurosciences Center" });
    expect(events[0].tags).toEqual(expect.arrayContaining(["talk", "learning"]));
  });

  it("skips virtual, staff-only and calendar-bookkeeping entries", () => {
    expect(normalizeLocalistEvent(feed, { ...base, experience: "virtual" }, WINDOW)).toEqual([]);
    expect(normalizeLocalistEvent(feed, { ...base, filters: { event_audience: [{ name: "Staff" }] } }, WINDOW)).toEqual([]);
    expect(
      normalizeLocalistEvent(feed, { ...base, filters: { ...base.filters, event_types: [{ name: "Academic Dates" }] } }, WINDOW),
    ).toEqual([]);
  });
});

describe("Alamo Drafthouse", () => {
  const feed = { source: "alamo_new_mission" as const, market: "sf", cinemaSlug: "new-mission", venue: "Alamo Drafthouse New Mission" };
  const session = (cinemaId: string, slug: string, date: string, utc: string) => ({
    cinemaId,
    presentationSlug: slug,
    businessDateClt: date,
    showTimeUtc: utc,
    status: "ONSALE",
  });
  const schedule: AlamoSchedule = {
    data: {
      market: [{ cinemas: [{ id: "0801", slug: "new-mission", timeZoneName: "America/Los_Angeles" }, { id: "0803", slug: "mountain-view" }] }],
      presentations: [{ slug: "paper-tiger", show: { title: "Paper Tiger" }, presentationAttributeSlugs: ["first-run"] }],
      sessions: [
        session("0801", "paper-tiger", "2026-12-11", "2026-12-12T05:00:00"),
        session("0801", "paper-tiger", "2026-12-11", "2026-12-12T02:00:00"),
        session("0801", "paper-tiger", "2026-12-12", "2026-12-13T02:00:00"),
        session("0803", "paper-tiger", "2026-12-11", "2026-12-12T03:00:00"),
        session("0801", "javascript:alert(1)", "2026-12-11", "2026-12-12T03:00:00"),
      ],
    },
  };

  it("keeps every showtime at the chosen cinema", () => {
    const events = normalizeAlamoSchedule(feed, schedule, WINDOW);
    expect(events.map((e) => [e.externalId, e.startAt])).toEqual([
      ["alamo_new_mission:paper-tiger:20261212T0200", "2026-12-12T02:00:00.000Z"],
      ["alamo_new_mission:paper-tiger:20261212T0500", "2026-12-12T05:00:00.000Z"],
      ["alamo_new_mission:paper-tiger:20261213T0200", "2026-12-13T02:00:00.000Z"],
    ]);
    expect(events[0]).toMatchObject({ url: "https://drafthouse.com/sf/show/paper-tiger", venue: "Alamo Drafthouse New Mission" });
    expect(events[0].tags).toEqual(expect.arrayContaining(["film", "movie"]));
  });

  it("fails loudly if the cinema disappears from the schedule", () => {
    expect(() => normalizeAlamoSchedule({ ...feed, cinemaSlug: "gone" }, schedule, WINDOW)).toThrow(/isn't in the schedule/);
  });
});

describe("SeatGeek", () => {
  const game = {
    id: 555,
    title: "Golden State Warriors at Los Angeles Lakers",
    url: "https://seatgeek.com/warriors-tickets/555",
    type: "nba",
    datetime_utc: "2026-12-12T03:30:00",
    datetime_local: "2026-12-11T19:30:00",
    taxonomies: [{ name: "sports" }, { name: "basketball" }, { name: "nba" }],
    performers: [{ name: "Golden State Warriors", image: "https://img.example/gsw.jpg" }],
    venue: { name: "Chase Center", timezone: "America/Los_Angeles" },
    stats: { lowest_price: 64 },
  };

  it("normalizes a game with search words for its sport", () => {
    const e = normalizeSeatGeekEvent(game)!;
    expect(e).toMatchObject({ externalId: "seatgeek:555", startAt: "2026-12-12T03:30:00.000Z", venue: "Chase Center", priceCents: 6400 });
    expect(e.tags).toEqual(expect.arrayContaining(["sports", "basketball", "nba"]));
    expect(normalizeSeatGeekEvent({ ...game, date_tbd: true })).toBeNull();
    expect(normalizeSeatGeekEvent({ ...game, time_tbd: true })!.tags).toContain("all day");
  });

  it("sends only the client id and stops paging at the total", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      void url;
      return jsonResponse({ events: [game], meta: { total: 1, per_page: 100 } });
    });
    const events = await fetchSeatGeekEvents({ clientId: "test-client-id-123456", area: { lat: 37.77, lon: -122.42, rangeMiles: 20 }, window: WINDOW, fetchImpl });
    // One request per slice of the window; the same event seen twice is kept once.
    expect(events).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const url = new URL(String(fetchImpl.mock.calls[0][0]));
    expect(url.searchParams.get("client_id")).toBe("test-client-id-123456");
    expect(url.searchParams.has("client_secret")).toBe(false);
  });

  it("covers the whole window, not just the first 300 events", async () => {
    // A busy area: 250 events in every slice, more than the old single list held in all.
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const from = new Date(`${url.searchParams.get("datetime_utc.gte")}Z`).getTime();
      const page = Number(url.searchParams.get("page"));
      const count = page < 3 ? 100 : 50;
      const events = Array.from({ length: count }, (_, i) => {
        const n = (page - 1) * 100 + i;
        const start = new Date(from + 60_000 * (n + 1)).toISOString().slice(0, 19);
        return { ...game, id: `${from}-${n}`, datetime_utc: start, datetime_local: start };
      });
      return jsonResponse({ events, meta: { total: 250, per_page: 100 } });
    });
    const events = await fetchSeatGeekEvents({ clientId: "test-client-id-123456", area: { lat: 37.77, lon: -122.42, rangeMiles: 20 }, window: WINDOW, fetchImpl });
    expect(events).toHaveLength(750);
    expect(fetchImpl).toHaveBeenCalledTimes(9);
    const gtes = fetchImpl.mock.calls.map((c) => new URL(String(c[0])).searchParams.get("datetime_utc.gte"));
    expect(new Set(gtes).size).toBe(3);
    // The last slice's events made it in: the list now reaches past the first two weeks.
    expect(events.at(-1)!.startAt > new Date(NOW.getTime() + 30 * 86_400_000).toISOString()).toBe(true);
    expect(events.map((e) => e.startAt)).toEqual([...events.map((e) => e.startAt)].sort());
  });

  it("finds a picture under any performer's image or images", () => {
    expect(performerImage([{ image: "https://img.example/a.jpg" }])).toBe("https://img.example/a.jpg");
    expect(performerImage([{ image: null, images: { small: "https://img.example/s.jpg", huge: "https://img.example/h.jpg" } }])).toBe(
      "https://img.example/h.jpg",
    );
    expect(performerImage([{ image: "//seatgeek.com/images/p.jpg" }])).toBe("https://seatgeek.com/images/p.jpg");
    expect(performerImage([{ name: "No picture" }, { images: { custom: "https://img.example/c.jpg" } }])).toBe("https://img.example/c.jpg");
    expect(performerImage([{ image: "javascript:alert(1)", images: {} }])).toBeNull();
    expect(performerImage([])).toBeNull();
    expect(normalizeSeatGeekEvent({ ...game, performers: [{ name: "Warriors", image: null, images: { huge: "https://img.example/h.jpg" } }] })!.coverUrl).toBe(
      "https://img.example/h.jpg",
    );
  });

  it("is off, not broken, without a client id", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "");
    await expect(PULLERS.seatgeek(WINDOW)).rejects.toBeInstanceOf(FeedNotConfigured);
    vi.unstubAllEnvs();
  });
});

describe("fetchJson", () => {
  it("refuses http, including through a redirect", async () => {
    await expect(fetchJson("http://example.com/feed", { fetchImpl: vi.fn() })).rejects.toThrow(/non-https/);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 301, headers: { location: "http://example.com/feed" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl })).rejects.toThrow(/non-https/);
  });

  it("follows redirects only within the same site", async () => {
    const away = vi.fn(async () => new Response(null, { status: 301, headers: { location: "https://elsewhere.example/feed" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl: away })).rejects.toThrow(/another site/);
    const www = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("www.") ? jsonResponse({ ok: true }) : new Response(null, { status: 301, headers: { location: "https://www.example.com/feed" } }),
    );
    await expect(fetchJson("https://example.com/feed", { fetchImpl: www })).resolves.toEqual({ ok: true });
  });

  it("follows a few https redirects, then gives up", async () => {
    const hop = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://example.com/next" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl: hop })).rejects.toThrow(/too many redirects/);
    expect(hop).toHaveBeenCalledTimes(4);
  });

  it("refuses oversized, non-JSON and broken bodies", async () => {
    const big = vi.fn(async () => new Response("x".repeat(2000), { headers: { "content-type": "application/json" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl: big, maxBytes: 1000 })).rejects.toThrow(/over 1000 bytes/);
    const html = vi.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl: html })).rejects.toThrow(/expected JSON/);
    const broken = vi.fn(async () => new Response("{nope", { headers: { "content-type": "application/json" } }));
    await expect(fetchJson("https://example.com/feed", { fetchImpl: broken })).rejects.toThrow(/valid JSON/);
  });

  it("sends Buddy's honest user agent", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      void url;
      void init;
      return jsonResponse({ ok: true });
    });
    await fetchJson("https://example.com/feed", { fetchImpl });
    expect((fetchImpl.mock.calls[0][1]!.headers as Record<string, string>)["User-Agent"]).toMatch(/^BuddyBot\//);
  });
});

describe("refreshFeed", () => {
  function pullers(pull: Puller) {
    return new Proxy({}, { get: () => pull }) as Record<FeedSourceId, Puller>;
  }

  it("pulls once per refresh window and keeps rows when a later pull fails", async () => {
    const db = await createTestDb();
    const pull = vi.fn<Puller>().mockResolvedValue([event("fort_mason", "1")]);
    expect(await refreshFeed(db, "fort_mason", { now: NOW, pullers: pullers(pull) })).toEqual({ status: "fetched", count: 1 });
    expect(await refreshFeed(db, "fort_mason", { now: new Date(NOW.getTime() + 60_000), pullers: pullers(pull) })).toEqual({ status: "cached" });
    expect(pull).toHaveBeenCalledTimes(1);

    pull.mockRejectedValue(new Error("HTTP 500 from fortmason.org"));
    const tomorrow = new Date(NOW.getTime() + 25 * 3_600_000);
    expect(await refreshFeed(db, "fort_mason", { now: tomorrow, pullers: pullers(pull) })).toMatchObject({ status: "error" });
    expect(await db.select().from(schema.events)).toHaveLength(1);
    expect(pull).toHaveBeenCalledTimes(2);
    // After an error, the next try waits an hour, not a day, and still reports the error meanwhile.
    expect(await refreshFeed(db, "fort_mason", { now: new Date(tomorrow.getTime() + 30 * 60_000), pullers: pullers(pull) })).toEqual({
      status: "error",
      detail: "HTTP 500 from fortmason.org",
    });
    expect(pull).toHaveBeenCalledTimes(2);
    expect(await refreshFeed(db, "fort_mason", { now: new Date(tomorrow.getTime() + 61 * 60_000), pullers: pullers(pull) })).toMatchObject({ status: "error" });
    expect(pull).toHaveBeenCalledTimes(3);
  });

  it("turns a Source off as soon as its key is removed, even right after a pull", async () => {
    const db = await createTestDb();
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const pull = vi.fn<Puller>().mockResolvedValue([]);
    expect(await refreshFeed(db, "seatgeek", { now: NOW, pullers: pullers(pull) })).toMatchObject({ status: "fetched" });
    vi.stubEnv("SEATGEEK_CLIENT_ID", "");
    expect(await refreshFeed(db, "seatgeek", { now: NOW, pullers: pullers(pull) })).toEqual({ status: "not_configured" });
    vi.unstubAllEnvs();
  });

  it("reports a Source with no key as not configured, and records nothing", async () => {
    const db = await createTestDb();
    const pull = vi.fn<Puller>().mockRejectedValue(new FeedNotConfigured());
    expect(await refreshFeed(db, "seatgeek", { now: NOW, pullers: pullers(pull) })).toEqual({ status: "not_configured" });
    expect(await db.select().from(schema.sourceFetches)).toHaveLength(0);
  });
});

describe("searching feed Sources", () => {
  async function seeded(rows: FeedEvent[]) {
    const db = await createTestDb();
    const [alex] = await db.insert(schema.users).values({ email: "alex@example.com", name: "Alex" }).returning();
    await upsertEvents(db, rows);
    // Mark every Source as freshly pulled so the adapters answer from these rows.
    for (const s of FEED_SOURCES) await db.insert(schema.sourceFetches).values({ source: s.id, city: "area", status: "ok", fetchedAt: NOW });
    return { db, user: user(alex.id) };
  }
  const source = (id: FeedSourceId) => FEED_SOURCES.find((s) => s.id === id)!;

  const warriors = event("seatgeek", "555", { title: "Golden State Warriors vs. Lakers", tags: ["nba", "basketball", "sports"] });
  const film = event("alamo_new_mission", "paper-tiger:2026-12-11", { title: "Paper Tiger", tags: ["film", "movie", "cinema"] });
  const filmLater = event("alamo_new_mission", "paper-tiger:2026-12-20", { title: "Paper Tiger", startAt: "2026-12-21T03:00:00.000Z", tags: ["film", "movie"] });
  const garden = event("sf_botanical_garden", "7", { title: "Free Day", priceCents: 0, tags: ["outdoors", "garden", "nature"] });

  it("finds sports, movies and gardens by kind, not just by title", async () => {
    vi.stubEnv("SEATGEEK_CLIENT_ID", "test-client-id-123456");
    const { db, user } = await seeded([warriors, film, filmLater, garden]);
    const run = (id: FeedSourceId, query: string) => feedAdapter(source(id)).run({ query }, { db, user, now: NOW });
    expect((await run("seatgeek", "basketball game")).listings.map((l) => l.id)).toEqual(["seatgeek:555"]);
    expect((await run("seatgeek", "sports")).listings).toHaveLength(1);
    // One card per film: its soonest showing.
    expect((await run("alamo_new_mission", "movies")).listings.map((l) => l.id)).toEqual(["alamo_new_mission:paper-tiger:2026-12-11"]);
    expect((await run("sf_botanical_garden", "free outdoors")).listings).toHaveLength(1);
    expect((await run("seatgeek", "opera")).listings).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("keeps an all-day listing findable all that day, and a later showing after the first starts", async () => {
    const exhibit = event("fort_mason", "x", { title: "Winter Light", startAt: "2026-12-07T18:00:00.000Z", tags: ["arts", "all day"] });
    const matinee = event("alamo_new_mission", "a", { title: "Paper Tiger", startAt: "2026-12-07T22:00:00.000Z", tags: ["film"] });
    const evening = event("alamo_new_mission", "b", { title: "Paper Tiger", startAt: "2026-12-08T04:00:00.000Z", tags: ["film"] });
    const { db, user } = await seeded([exhibit, matinee, evening]);
    const afternoon = new Date("2026-12-07T23:30:00.000Z"); // 3:30pm Pacific
    expect((await feedAdapter(source("fort_mason")).run({ query: "art" }, { db, user, now: afternoon })).listings.map((l) => l.id)).toEqual([
      "fort_mason:x",
    ]);
    expect((await feedAdapter(source("alamo_new_mission")).run({ query: "film" }, { db, user, now: afternoon })).listings.map((l) => l.id)).toEqual([
      "alamo_new_mission:b",
    ]);
    // A cutoff earlier than the listing's 10am start leaves it out.
    expect(
      (await feedAdapter(source("fort_mason")).run({ query: "art", before: "2026-12-07T08:00:00-08:00" }, { db, user, now: afternoon })).listings,
    ).toEqual([]);
    const nextDay = new Date("2026-12-08T16:00:00.000Z"); // 8am Pacific, still inside the refresh window
    expect((await feedAdapter(source("fort_mason")).run({ query: "art" }, { db, user, now: nextDay })).listings).toEqual([]);
  });

  it("searches every saved showtime, not just the first few hundred", async () => {
    const busy = Array.from({ length: 700 }, (_, i) =>
      event("alamo_new_mission", `busy${i}`, { title: `Busy Film ${i % 6}`, startAt: new Date(NOW.getTime() + (i + 1) * 60_000).toISOString(), tags: ["film"] }),
    );
    const unique = event("alamo_new_mission", "unique", { title: "Unique Feature", startAt: "2026-12-20T03:00:00.000Z", tags: ["film"] });
    const { db, user } = await seeded([...busy, unique]);
    const found = await feedAdapter(source("alamo_new_mission")).run({ query: "unique feature" }, { db, user, now: NOW });
    expect(found.listings.map((l) => l.id)).toEqual(["alamo_new_mission:unique"]);
  });

  it("answers a vague question with the soonest things, inside the dates asked for", async () => {
    const { db, user } = await seeded([film, filmLater]);
    const adapter = feedAdapter(source("alamo_new_mission"));
    const vague = await adapter.run({ query: "what's on this weekend" }, { db, user, now: NOW });
    expect(vague.listings.map((l) => l.id)).toEqual(["alamo_new_mission:paper-tiger:2026-12-11"]);
    // A busy feed gives a vague question only its soonest few.
    const many = Array.from({ length: 8 }, (_, i) => event("alamo_new_mission", `m${i}`, { title: `Film ${i}`, tags: ["film"] }));
    const busy = await seeded(many);
    expect((await adapter.run({ query: "anything fun" }, { db: busy.db, user: busy.user, now: NOW })).listings).toHaveLength(3);
    expect((await adapter.run({ query: "film" }, { db: busy.db, user: busy.user, now: NOW })).listings).toHaveLength(8);
    const later = await adapter.run({ query: "movie", after: "2026-12-18T00:00:00-08:00", before: "2026-12-22T00:00:00-08:00" }, { db, user, now: NOW });
    expect(later.listings.map((l) => l.id)).toEqual(["alamo_new_mission:paper-tiger:2026-12-20"]);
  });

  it("stays out of cities it doesn't cover", async () => {
    const { db, user } = await seeded([film]);
    const result = await feedAdapter(source("alamo_new_mission")).run({ query: "movie", location: "New York" }, { db, user, now: NOW });
    expect(result).toEqual({ listings: [], reports: [{ source: "alamo_new_mission", status: "unsupported_city" }] });
  });

  it("answers from saved rows when a refresh runs long", async () => {
    const db = await createTestDb();
    const [alex] = await db.insert(schema.users).values({ email: "alex@example.com", name: "Alex" }).returning();
    await upsertEvents(db, [film]);
    // No fetch recorded, so a refresh is due; this one never finishes in time.
    const adapter = feedAdapter(source("alamo_new_mission"), { inlineMs: 20 });
    let finish: (events: FeedEvent[]) => void = () => {};
    const hang = vi.spyOn(PULLERS, "alamo_new_mission").mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const result = await adapter.run({ query: "movie" }, { db, user: user(alex.id), now: NOW });
    expect(result.listings.map((l) => l.id)).toEqual([film.externalId]);
    // The late pull still lands for the next search.
    finish([filmLater]);
    await vi.waitFor(async () => expect(await db.select().from(schema.events)).toHaveLength(2));
    hang.mockRestore();
  });

  it("never reaches artist matching, which feeds Buddy's suggestions to friends", async () => {
    const { db } = await seeded([{ ...warriors, lineup: ["Golden State Warriors"] }]);
    expect(await getUpcomingMusicEvents(db, NOW, WINDOW.to)).toEqual([]);
  });
});

describe("log redaction", () => {
  it("hides keys sent in query strings", () => {
    expect(redactSecrets("GET /2/events?client_id=abcdef1234567890&page=1")).toBe("GET /2/events?client_id=[redacted]&page=1");
    expect(redactSecrets("discovery/v2/events.json?apikey=ZYXWVUT987654321")).toBe("discovery/v2/events.json?apikey=[redacted]");
  });
});
