import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, type Db } from "@/lib/db";
import { refreshCityMusicEvents, type MusicFetchers } from "./ingest";
import { RaBlockedError } from "./ra";
import { getUpcomingMusicEvents } from "./store";
import type { MusicEvent } from "./types";

const CITY = "San Francisco, CA";
const NOW = new Date("2026-12-05T20:00:00Z");

function show(id: string, source: MusicEvent["source"] = "resident_advisor"): MusicEvent {
  return {
    source,
    externalId: `${source}:${id}`,
    title: `Show ${id}`,
    url: `https://example.com/${id}`,
    startAt: "2026-12-12T05:00:00.000Z",
    endAt: null,
    timezone: "America/Los_Angeles",
    venue: "Somewhere",
    neighborhood: null,
    priceCents: 2000,
    soldOut: false,
    coverUrl: null,
    tags: ["music"],
    lineup: [`Artist ${id}`],
  };
}

describe("refreshCityMusicEvents", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("stores shows from both sources, then serves from cache for a day", async () => {
    const fetchers: MusicFetchers = {
      resident_advisor: vi.fn(async () => [show("1")]),
      ticketmaster: vi.fn(async () => [show("2", "ticketmaster")]),
    };

    const first = await refreshCityMusicEvents(db, CITY, { now: NOW, fetchers });
    expect(first.map((o) => o.status)).toEqual(["fetched", "fetched"]);

    const later = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    const second = await refreshCityMusicEvents(db, CITY, { now: later, fetchers });
    expect(second.map((o) => o.status)).toEqual(["cached", "cached"]);
    expect(fetchers.resident_advisor).toHaveBeenCalledTimes(1);

    const stored = await getUpcomingMusicEvents(db, NOW, new Date("2027-01-01"));
    expect(stored.map((e) => e.externalId).sort()).toEqual(["resident_advisor:1", "ticketmaster:2"]);
    expect(stored.find((e) => e.source === "resident_advisor")?.lineup).toEqual(["Artist 1"]);
  });

  it("keeps earlier shows and waits a day after RA blocks us", async () => {
    await refreshCityMusicEvents(db, CITY, {
      now: NOW,
      fetchers: { resident_advisor: async () => [show("1")], ticketmaster: async () => [] },
    });

    const blocked = vi.fn(async () => {
      throw new RaBlockedError(403, "RA refused the request (HTTP 403)");
    });
    const dayLater = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
    const result = await refreshCityMusicEvents(db, CITY, {
      now: dayLater,
      fetchers: { resident_advisor: blocked, ticketmaster: async () => [] },
    });
    expect(result[0]).toMatchObject({ source: "resident_advisor", status: "blocked" });

    // Still there after the block.
    const stored = await getUpcomingMusicEvents(db, NOW, new Date("2027-01-01"));
    expect(stored.map((e) => e.externalId)).toContain("resident_advisor:1");

    // No retry within the next day.
    const soonAfter = new Date(dayLater.getTime() + 60 * 60 * 1000);
    await refreshCityMusicEvents(db, CITY, {
      now: soonAfter,
      fetchers: { resident_advisor: blocked, ticketmaster: async () => [] },
    });
    expect(blocked).toHaveBeenCalledTimes(1);
  });

  it("updates a show in place when it is pulled again", async () => {
    await refreshCityMusicEvents(db, CITY, {
      now: NOW,
      fetchers: { resident_advisor: async () => [show("1")], ticketmaster: async () => [] },
    });
    const changed = { ...show("1"), lineup: ["Artist 1", "Late Addition"] };
    await refreshCityMusicEvents(db, CITY, {
      now: new Date(NOW.getTime() + 25 * 60 * 60 * 1000),
      fetchers: { resident_advisor: async () => [changed], ticketmaster: async () => [] },
    });
    const stored = await getUpcomingMusicEvents(db, NOW, new Date("2027-01-01"));
    expect(stored).toHaveLength(1);
    expect(stored[0].lineup).toEqual(["Artist 1", "Late Addition"]);
  });
});
