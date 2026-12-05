import { describe, expect, it, vi } from "vitest";
import fixture from "../../../data/fixtures/ra-sf.json";
import {
  BUDDY_USER_AGENT,
  RaBlockedError,
  fetchRaListings,
  normalizeRaListing,
  parseCostCents,
  raAreaForCity,
  type RaListing,
} from "./ra";

const listings = fixture.listings as RaListing[];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

describe("parseCostCents", () => {
  it("reads RA's free-text prices", () => {
    expect(parseCostCents("")).toBeNull();
    expect(parseCostCents(null)).toBeNull();
    expect(parseCostCents("0")).toBe(0);
    expect(parseCostCents("Free")).toBe(0);
    expect(parseCostCents("15.00")).toBe(1500);
    expect(parseCostCents("$18")).toBe(1800);
    expect(parseCostCents("$13.00 - 25.00")).toBe(1300);
    expect(parseCostCents("33.85")).toBe(3385);
  });
});

describe("normalizeRaListing", () => {
  it("converts SF wall-clock times to UTC and keeps the lineup", () => {
    const event = normalizeRaListing({
      listingDate: "2026-12-05T00:00:00.000",
      event: {
        id: "1",
        title: "Test night",
        date: "2026-12-05T00:00:00.000",
        startTime: "2026-12-05T21:30:00.000",
        endTime: "2026-12-06T01:30:00.000",
        contentUrl: "/events/1",
        cost: "$20",
        venue: { name: "Public Works" },
        artists: [{ name: "Artist One" }, { name: "Artist Two" }],
        genres: [{ name: "Deep House" }],
        images: [],
      },
    });
    expect(event).toMatchObject({
      source: "resident_advisor",
      externalId: "ra:1",
      url: "https://ra.co/events/1",
      // 21:30 PST = 05:30 UTC the next day.
      startAt: "2026-12-06T05:30:00.000Z",
      endAt: "2026-12-06T09:30:00.000Z",
      venue: "Public Works",
      priceCents: 2000,
      coverUrl: null,
      lineup: ["Artist One", "Artist Two"],
    });
    expect(event.tags).toContain("deep house");
  });

  it("handles daylight saving time", () => {
    const event = normalizeRaListing({
      ...listings[0],
      event: { ...listings[0].event, startTime: "2027-07-10T22:00:00.000", endTime: null },
    });
    // 22:00 PDT = 05:00 UTC.
    expect(event.startAt).toBe("2027-07-11T05:00:00.000Z");
  });

  it("normalizes every row of the real SF capture", () => {
    const events = listings.map((l) => normalizeRaListing(l));
    expect(events.length).toBeGreaterThan(10);
    expect(new Set(events.map((e) => e.externalId)).size).toBe(events.length);
    for (const e of events) {
      expect(e.url).toMatch(/^https:\/\/ra\.co\/events\/\d+$/);
      expect(Number.isNaN(Date.parse(e.startAt))).toBe(false);
    }
    // Some RA listings have no artists announced yet; most do.
    expect(events.filter((e) => e.lineup.length > 0).length).toBeGreaterThan(events.length / 2);
  });
});

describe("raAreaForCity", () => {
  it("knows San Francisco and returns null elsewhere", () => {
    expect(raAreaForCity("San Francisco, CA")?.id).toBe(218);
    expect(raAreaForCity("Boise, ID")).toBeNull();
  });
});

describe("fetchRaListings", () => {
  const range = { areaId: 218, from: new Date("2026-12-05"), to: new Date("2027-01-04"), pauseMs: 0 };

  it("identifies as BuddyBot, pages, and de-duplicates multi-day listings", async () => {
    const page1 = listings.slice(0, 2);
    const page2 = [listings[1], listings[2]]; // listings[1] repeats (multi-day event)
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const { variables } = JSON.parse(String(init?.body));
      const data = variables.page === 1 ? page1 : page2;
      return jsonResponse({ data: { eventListings: { data, totalResults: 60 } } });
    });

    const result = await fetchRaListings({ ...range, fetchImpl: fetchImpl as typeof fetch });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const headers = fetchImpl.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe(BUDDY_USER_AGENT);
    expect(result.map((l) => l.event.id)).toEqual([
      listings[0].event.id,
      listings[1].event.id,
      listings[2].event.id,
    ]);
  });

  it("stops on a block instead of retrying", async () => {
    const fetchImpl = vi.fn(async () => new Response("Forbidden", { status: 403 }));
    await expect(fetchRaListings({ ...range, fetchImpl: fetchImpl as typeof fetch })).rejects.toBeInstanceOf(
      RaBlockedError,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("treats an HTML bot challenge as a block", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("<html>challenge</html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    await expect(fetchRaListings({ ...range, fetchImpl: fetchImpl as typeof fetch })).rejects.toBeInstanceOf(
      RaBlockedError,
    );
  });
});
