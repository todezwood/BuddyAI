import { describe, expect, it } from "vitest";
import { lumaFixtureEvents, normalizeLumaEntry } from "./luma";

describe("normalizeLumaEntry", () => {
  it("maps a Luma search entry to a NormalizedEvent", () => {
    const event = normalizeLumaEntry(
      {
        api_id: "evt-123",
        name: "NightFlow",
        url: "https://luma.com/abc",
        start_at: "2026-12-19T03:00:00.000Z",
        end_at: "2026-12-19T07:00:00.000Z",
        timezone: "America/Los_Angeles",
        geo_address_info: { mode: "shown", address: "HeartLab", sublocality: "Mission District" },
        ticket_info: { is_free: false, is_sold_out: false, price: { cents: 2500 } },
      },
      ["edm"],
    );
    expect(event).toMatchObject({
      externalId: "luma:evt-123",
      venue: "HeartLab",
      neighborhood: "Mission District",
      priceCents: 2500,
      soldOut: false,
      tags: ["edm"],
    });
  });

  it("hides obfuscated addresses and marks free events as 0", () => {
    const event = normalizeLumaEntry({
      api_id: "evt-456",
      name: "Secret show",
      url: "https://luma.com/def",
      start_at: "2026-12-20T03:00:00.000Z",
      geo_address_info: { mode: "obfuscated", sublocality: "SoMa" },
      ticket_info: { is_free: true, price: null },
    });
    expect(event.venue).toBeNull();
    expect(event.neighborhood).toBe("SoMa");
    expect(event.priceCents).toBe(0);
  });
});

describe("Luma SF fixture", () => {
  const events = lumaFixtureEvents();

  it("has unique ids, Luma links and tags on every event", () => {
    expect(events.length).toBeGreaterThan(15);
    expect(new Set(events.map((e) => e.externalId)).size).toBe(events.length);
    for (const e of events) {
      expect(e.url).toMatch(/^https:\/\/luma\.com\//);
      expect(e.tags.length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(e.startAt))).toBe(false);
    }
  });
});
