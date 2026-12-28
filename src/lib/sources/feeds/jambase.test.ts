import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { ticketSite } from "@/lib/events/links";
import { countSourcePulls, getEventCards, getUpcomingEvents, upsertEvents } from "@/lib/events/store";
import { UNAVAILABLE_TAG } from "@/lib/events/types";
import { redactSecrets } from "@/lib/log";
import type { FeedEvent } from "./common";
import { refreshFeed } from "./ingest";
import { fetchJamBaseEvents, JAMBASE_MAX_PAGES, localDay, normalizeJamBaseEvent, type JamBaseEvent } from "./jambase";

// Made-up events in the shape of JamBase's v3 API spec. No test touches the network.

const KEY = "jbd_test_abcdefghijklmnop";
const NOW = new Date("2026-12-28T18:00:00.000Z"); // Mon Dec 28, 10am in San Francisco
const DAY = 86_400_000;
const WINDOW = { from: NOW, to: new Date(NOW.getTime() + 45 * DAY) };
const AREA = { lat: 37.7749, lon: -122.4194, rangeMiles: 20 };

function show(id: number, overrides: Partial<JamBaseEvent> = {}): JamBaseEvent {
  return {
    identifier: `jambase:${id}`,
    name: `Band ${id} at The Knockout`,
    url: `https://www.jambase.com/show/band-${id}`,
    image: "https://www.jambase.com/band.jpg",
    eventStatus: "scheduled",
    startDate: "2027-01-08T20:00:00",
    offers: [{ category: "ticketingLinkPrimary", url: `https://link.dice.fm/abc${id}?x=1` }],
    performer: [{ name: `Band ${id}`, genre: ["punk"], "x-isHeadliner": true, "x-performanceRank": 1 }],
    location: { name: "The Knockout", address: { "x-timezone": "America/Los_Angeles" } },
    ...overrides,
  };
}

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

// A fake JamBase: answers /quota and pages of events, and keeps the calls made.
function fakeApi(pages: JamBaseEvent[][], { left = 900 as unknown, total, totalPages, failPage }: { left?: unknown; total?: number; totalPages?: number; failPage?: number } = {}) {
  const urls: URL[] = [];
  const headers: Record<string, string>[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    urls.push(url);
    headers.push(init?.headers as Record<string, string>);
    if (url.pathname.endsWith("/quota")) return json({ remainingCalls: left });
    const page = Number(url.searchParams.get("page"));
    if (page === failPage) return new Response("no", { status: 500 });
    return json({
      events: pages[page - 1] ?? [],
      pagination: { totalItems: total ?? new Set(pages.flat().map((e) => e.identifier)).size, totalPages: totalPages ?? pages.length },
    });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, urls, headers, eventCalls: () => urls.filter((u) => u.pathname.endsWith("/events")) };
}

beforeEach(() => {
  vi.stubEnv("JAMBASE_API_KEY", KEY);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network call in a test");
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reading a JamBase event", () => {
  it("reads the venue's local time, the lineup and the genres", () => {
    const e = normalizeJamBaseEvent(
      show(1, {
        performer: [
          { name: "Opener", genre: ["hip-hop-rap"], "x-performanceRank": 1 },
          { name: "Headliner", genre: ["edm"], "x-isHeadliner": true, "x-performanceRank": 2 },
        ],
      }),
    )!;
    expect(e).toMatchObject({ externalId: "jambase:1", title: "Band 1", venue: "The Knockout", startAt: "2027-01-09T04:00:00.000Z", endAt: null, priceCents: null });
    expect(e.lineup).toEqual(["Headliner", "Opener"]);
    expect(e.tags).toEqual(expect.arrayContaining(["concert", "music", "hip hop rap", "electronic"]));
    expect(e.tags).not.toContain("techno");
    const ny = normalizeJamBaseEvent(show(2, { location: { name: "X", address: { "x-timezone": "America/New_York" } } }))!;
    expect(ny.startAt).toBe("2027-01-09T01:00:00.000Z");
  });

  it("decodes names, however many times they were encoded", () => {
    for (const name of ["Big Sandy & His Boys", "Big Sandy &amp; His Boys", "Big Sandy &amp;amp; His Boys", "Big Sandy &amp;amp;amp; His Boys", "Big Sandy &amp;amp;amp;amp; His Boys"]) {
      const e = normalizeJamBaseEvent(show(1, { name: `${name} at The Knockout`, performer: [{ name }] }))!;
      expect([e.title, e.lineup?.[0]]).toEqual(["Big Sandy & His Boys", "Big Sandy & His Boys"]);
    }
  });

  it("never makes up a time: uses doors, or skips the event", () => {
    expect(normalizeJamBaseEvent(show(1, { startDate: "2027-01-08", doorTime: "2027-01-08T19:00:00" }))!.startAt).toBe("2027-01-09T03:00:00.000Z");
    expect(normalizeJamBaseEvent(show(1, { startDate: "2027-01-08T00:00:00", doorTime: "2027-01-08T19:00:00" }))!.startAt).toBe("2027-01-09T03:00:00.000Z");
    expect(normalizeJamBaseEvent(show(1, { startDate: "2027-01-08" }))).toBeNull();
    expect(normalizeJamBaseEvent(show(1, { startDate: "2027-01-08T00:00:00" }))).toBeNull();
  });

  it("keeps the ticket link exactly as sent, and never uses a resale one", () => {
    const odd = "https://LINK.dice.fm/a?u=https%3A%2F%2Fdice.fm%2Fx&n={1}";
    expect(normalizeJamBaseEvent(show(1, { offers: [{ category: "ticketingLinkSecondary", url: "https://resale.example/1" }, { category: "ticketingLinkPrimary", url: odd }] }))!.url).toBe(odd);
    for (const offers of [undefined, [], [{ category: "ticketingLinkSecondary", url: "https://resale.example/1" }], [{ category: "ticketingLinkPrimary", url: "javascript:alert(1)" }], [{ category: "ticketingLinkPrimary", url: "http://plain.example/1" }]]) {
      expect(normalizeJamBaseEvent(show(1, { offers }))!.url).toBe("https://www.jambase.com/show/band-1");
    }
    expect(normalizeJamBaseEvent(show(1, { offers: [], url: "javascript:alert(1)" }))).toBeNull();
  });

  it("refuses ids that aren't JamBase's, and marks shows that are off", () => {
    expect(normalizeJamBaseEvent(show(1, { identifier: "ra:999" }))).toBeNull();
    expect(normalizeJamBaseEvent(show(1, { eventStatus: "cancelled" }))!.tags).toContain(UNAVAILABLE_TAG);
    expect(normalizeJamBaseEvent(show(1, { eventStatus: "postponed" }))!.tags).toContain(UNAVAILABLE_TAG);
    expect(normalizeJamBaseEvent(show(1, { eventStatus: "rescheduled" }))!.tags).not.toContain(UNAVAILABLE_TAG);
    expect(normalizeJamBaseEvent(show(1, { isAccessibleForFree: true }))!.priceCents).toBe(0);
  });
});

describe("calling JamBase", () => {
  const pull = (api: ReturnType<typeof fakeApi>, extra: Partial<Parameters<typeof fetchJamBaseEvents>[0]> = {}) =>
    fetchJamBaseEvents({ key: KEY, area: AREA, window: WINDOW, fetchImpl: api.fetchImpl, ...extra });

  it("checks the quota first, sends the key only in a header, and drops repeats across pages", async () => {
    const api = fakeApi([[show(1), show(2)], [show(2), show(3)]]);
    const onComplete = vi.fn();
    const events = await pull(api, { onComplete });
    expect(events.map((e) => e.externalId)).toEqual(["jambase:1", "jambase:2", "jambase:3"]);
    expect(api.urls[0].pathname).toBe("/v3/quota");
    expect(api.urls.some((u) => u.href.includes("jbd_"))).toBe(false);
    expect(api.headers.every((h) => h.Authorization === `Bearer ${KEY}` && h["User-Agent"].startsWith("BuddyBot/"))).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("asks for San Francisco's today, not UTC's", async () => {
    const evening = new Date("2026-12-29T03:00:00.000Z"); // 7pm on Dec 28
    expect(localDay(evening)).toBe("2026-12-28");
    const api = fakeApi([[show(1)]]);
    await pull(api, { window: { from: evening, to: WINDOW.to } });
    expect(api.eventCalls()[0].searchParams.get("eventDateFrom")).toBe("2026-12-28");
  });

  it("stops at the page cap and doesn't call that complete", async () => {
    const api = fakeApi(Array.from({ length: 12 }, (_, i) => [show(i + 1)]));
    const onComplete = vi.fn();
    expect(await pull(api, { onComplete })).toHaveLength(JAMBASE_MAX_PAGES);
    expect(api.eventCalls()).toHaveLength(JAMBASE_MAX_PAGES);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("makes no event call when the quota is low or can't be read", async () => {
    for (const left of [49, null, "lots"]) {
      const api = fakeApi([[show(1)]], { left });
      await expect(pull(api)).rejects.toThrow(/^skipped:/);
      expect(api.eventCalls()).toHaveLength(0);
    }
    const down = vi.fn(async () => new Response("no", { status: 503 }));
    await expect(fetchJamBaseEvents({ key: KEY, area: AREA, window: WINDOW, fetchImpl: down as unknown as typeof fetch })).rejects.toThrow(/^skipped:/);
    expect(down).toHaveBeenCalledTimes(1);
  });

  it("never follows a redirect with the key", async () => {
    const hop = vi.fn(async (url: string) =>
      url.endsWith("/quota") ? json({ remainingCalls: 900 }) : new Response(null, { status: 302, headers: { location: "https://api.data.jambase.com/elsewhere" } }),
    );
    await expect(fetchJamBaseEvents({ key: KEY, area: AREA, window: WINDOW, fetchImpl: hop as unknown as typeof fetch })).rejects.toThrow("too many redirects");
    expect(hop).toHaveBeenCalledTimes(2);
  });

  it("treats an empty or odd answer as a failure, not as no concerts", async () => {
    await expect(pull(fakeApi([[]]))).rejects.toThrow("unexpected response");
    const odd = vi.fn(async (url: string) => json(url.endsWith("/quota") ? { remainingCalls: 900 } : { hello: 1 }));
    await expect(fetchJamBaseEvents({ key: KEY, area: AREA, window: WINDOW, fetchImpl: odd as unknown as typeof fetch })).rejects.toThrow("unexpected response");
  });
});

describe("keeping JamBase within budget", () => {
  const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

  it("pulls once a day", async () => {
    const db = await createTestDb();
    const api = fakeApi([[show(1)]]);
    expect(await refreshFeed(db, "jambase", { now: NOW, fetchImpl: api.fetchImpl })).toEqual({ status: "fetched", count: 1 });
    expect(await refreshFeed(db, "jambase", { now: at(23), fetchImpl: api.fetchImpl })).toEqual({ status: "cached" });
    expect(api.eventCalls()).toHaveLength(1);
    expect(await refreshFeed(db, "jambase", { now: at(24.1), fetchImpl: api.fetchImpl })).toMatchObject({ status: "fetched" });
    expect(await db.select().from(schema.sourceFetches)).toHaveLength(2);
  });

  it("makes at most 3 failing pulls in 24 hours, and keeps the pages that arrived", async () => {
    const db = await createTestDb();
    const api = fakeApi([[show(1)], [show(2)]], { failPage: 2 });
    for (let h = 0; h < 24; h++) await refreshFeed(db, "jambase", { now: at(h * 1.01), fetchImpl: api.fetchImpl });
    expect(api.eventCalls()).toHaveLength(3 * 2);
    expect((await getUpcomingEvents(db, ["jambase"], NOW, WINDOW.to)).map((e) => e.externalId)).toEqual(["jambase:1"]);
  });

  it("doesn't count a pull skipped for quota toward the 3", async () => {
    const db = await createTestDb();
    const low = fakeApi([[show(1)]], { left: 3 });
    for (let h = 0; h < 5; h++) expect(await refreshFeed(db, "jambase", { now: at(h * 1.01), fetchImpl: low.fetchImpl })).toMatchObject({ status: "error" });
    expect(low.eventCalls()).toHaveLength(0);
    expect(await countSourcePulls(db, "jambase", at(-1))).toBe(0);
    expect(await refreshFeed(db, "jambase", { now: at(6), fetchImpl: fakeApi([[show(1)]]).fetchImpl })).toMatchObject({ status: "fetched" });
  });

  it("calls nothing if the pull can't be written down first", async () => {
    const db = await createTestDb();
    const api = fakeApi([[show(1)]]);
    const store = await import("@/lib/events/store");
    vi.spyOn(store, "reserveSourceFetch").mockRejectedValue(new Error("db down"));
    await expect(refreshFeed(db, "jambase", { now: NOW, fetchImpl: api.fetchImpl })).rejects.toThrow("db down");
    expect(api.urls).toHaveLength(0);
  });

  it("does nothing without a key", async () => {
    const db = await createTestDb();
    vi.stubEnv("JAMBASE_API_KEY", " ");
    const api = fakeApi([[show(1)]]);
    expect(await refreshFeed(db, "jambase", { now: NOW, fetchImpl: api.fetchImpl })).toEqual({ status: "not_configured" });
    expect(api.urls).toHaveLength(0);
    expect(await db.select().from(schema.sourceFetches)).toHaveLength(0);
  });

  it("keeps keys out of logs and saved errors", async () => {
    expect(redactSecrets(`failed for ${KEY}`)).toBe("failed for jbd_[redacted]");
    const db = await createTestDb();
    const pullers = new Proxy({}, { get: () => async () => { throw new Error(`bad header Bearer ${KEY}`); } }) as never;
    for (const id of ["jambase", "fort_mason"] as const) await refreshFeed(db, id, { now: NOW, pullers });
    const saved = await db.select().from(schema.sourceFetches);
    expect(saved).toHaveLength(2);
    expect(JSON.stringify(saved)).not.toContain("abcdefgh");
  });
});

describe("shows that are cancelled or taken down", () => {
  const next = new Date(NOW.getTime() + 25 * 3_600_000);
  const ids = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
    (await getUpcomingEvents(db, ["jambase"], NOW, WINDOW.to)).map((e) => e.externalId).sort();

  it("hides one that's gone, marks its old card, and shows it again if it returns", async () => {
    const db = await createTestDb();
    await refreshFeed(db, "jambase", { now: NOW, fetchImpl: fakeApi([[show(1), show(2), show(3)]]).fetchImpl });
    await refreshFeed(db, "jambase", { now: next, fetchImpl: fakeApi([[show(1), show(2, { eventStatus: "cancelled" })]]).fetchImpl });
    // Two of three gone from the list would be refused; one cancelled and one missing is fine.
    expect(await ids(db)).toEqual(["jambase:1"]);
    expect((await getEventCards(db, ["jambase:3", "jambase:1"])).map((c) => c.unavailable)).toEqual([true, undefined]);
    await refreshFeed(db, "jambase", { now: new Date(next.getTime() + 25 * 3_600_000), fetchImpl: fakeApi([[show(1), show(2), show(3)]]).fetchImpl });
    expect(await ids(db)).toEqual(["jambase:1", "jambase:2", "jambase:3"]);
  });

  it("hides nothing after a partial pull or one that lost most events", async () => {
    const db = await createTestDb();
    await refreshFeed(db, "jambase", { now: NOW, fetchImpl: fakeApi([[show(1), show(2), show(3), show(4)]]).fetchImpl });
    await refreshFeed(db, "jambase", { now: next, fetchImpl: fakeApi([[show(1), show(2), show(3)]], { total: 4 }).fetchImpl });
    expect(await ids(db)).toHaveLength(4);
    await refreshFeed(db, "jambase", { now: new Date(next.getTime() + 25 * 3_600_000), fetchImpl: fakeApi([[show(1)]]).fetchImpl });
    expect(await ids(db)).toHaveLength(4);
  });

  it("leaves tonight's shows and other Sources alone", async () => {
    const db = await createTestDb();
    const tonight = show(9, { startDate: "2026-12-28T21:00:00" });
    const other: FeedEvent = { ...normalizeJamBaseEvent(show(5))!, source: "seatgeek", externalId: "seatgeek:5" };
    await upsertEvents(db, [normalizeJamBaseEvent(tonight)!, other]);
    await refreshFeed(db, "jambase", { now: NOW, fetchImpl: fakeApi([[show(1)]]).fetchImpl });
    expect(await ids(db)).toEqual(["jambase:1", "jambase:9"]);
    expect(await getUpcomingEvents(db, ["seatgeek"], NOW, WINDOW.to)).toHaveLength(1);
  });
});

describe("naming where tickets are sold", () => {
  it("knows sellers by their exact site, and leaves the rest unnamed", () => {
    expect(ticketSite("https://link.dice.fm/abc")).toBe("DICE");
    expect(ticketSite("https://www.tixr.com/e/1")).toBe("Tixr");
    for (const url of ["https://dice.fm.evil.example/a", "https://notdice.fm/a", "https://ticketmaster.evyy.net/c/1", "nonsense"]) expect(ticketSite(url)).toBeNull();
  });
});
