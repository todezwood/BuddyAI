import { describe, expect, it, vi } from "vitest";
import { fetchTicketmasterMusic, normalizeTicketmasterEvent, type TmEvent } from "./ticketmaster";

// Synthetic event in the documented Discovery API v2 shape (no real data).
const sample: TmEvent = {
  id: "vvG1zZ9example",
  name: "Example Band with Opening Act",
  url: "https://www.ticketmaster.com/event/vvG1zZ9example",
  dates: {
    start: { localDate: "2027-02-14", localTime: "20:00:00", dateTime: "2027-02-15T04:00:00Z" },
    timezone: "America/Los_Angeles",
    status: { code: "onsale" },
  },
  priceRanges: [
    { min: 45.5, max: 120, currency: "USD" },
    { min: 39, max: 39, currency: "USD" },
  ],
  images: [
    { url: "https://img.example/small.jpg", ratio: "16_9", width: 640 },
    { url: "https://img.example/big.jpg", ratio: "16_9", width: 2048 },
    { url: "https://img.example/square.jpg", ratio: "1_1", width: 3000 },
  ],
  classifications: [{ segment: { name: "Music" }, genre: { name: "Rock" }, subGenre: { name: "Undefined" } }],
  _embedded: {
    venues: [{ name: "The Example Theater", city: { name: "San Francisco" } }],
    attractions: [{ name: "Example Band" }, { name: "Opening Act" }],
  },
};

describe("normalizeTicketmasterEvent", () => {
  it("maps lineup, lowest price, widest 16:9 image and genre tags", () => {
    expect(normalizeTicketmasterEvent(sample)).toMatchObject({
      source: "ticketmaster",
      externalId: "tm:vvG1zZ9example",
      startAt: "2027-02-15T04:00:00.000Z",
      venue: "The Example Theater",
      neighborhood: "San Francisco",
      priceCents: 3900,
      coverUrl: "https://img.example/big.jpg",
      tags: ["music", "concert", "rock"],
      lineup: ["Example Band", "Opening Act"],
      soldOut: false,
    });
  });

  it("falls back to local date and time when there is no UTC dateTime", () => {
    const event = normalizeTicketmasterEvent({
      ...sample,
      dates: { ...sample.dates, start: { localDate: "2027-02-14", localTime: "20:00:00" } },
    });
    expect(event?.startAt).toBe("2027-02-15T04:00:00.000Z");
  });

  it.each(["canceled", "cancelled", "postponed"])("drops %s events", (code) => {
    expect(normalizeTicketmasterEvent({ ...sample, dates: { ...sample.dates, status: { code } } })).toBeNull();
  });

  it("says sales ended only once the public sale has started", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    const offsale = (startDateTime: string) =>
      normalizeTicketmasterEvent(
        { ...sample, dates: { ...sample.dates, status: { code: "offsale" } }, sales: { public: { startDateTime } } },
        now,
      )?.soldOut;
    expect(offsale("2026-11-01T17:00:00Z")).toBe(true);
    expect(offsale("2026-12-12T18:00:00Z")).toBe(false);
  });
});

describe("fetchTicketmasterMusic", () => {
  it("asks for music near the geoPoint and follows pages", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const page = Number(new URL(String(url)).searchParams.get("page"));
      return Response.json({
        _embedded: { events: [{ ...sample, id: `e${page}` }] },
        page: { size: 199, totalElements: 2, totalPages: 2, number: page },
      });
    });

    const events = await fetchTicketmasterMusic({
      apiKey: "test-key",
      geoPoint: "9q8yy",
      radiusMiles: 40,
      from: new Date("2026-12-05T00:00:00.123Z"),
      to: new Date("2027-01-04T00:00:00Z"),
      fetchImpl: fetchImpl as typeof fetch,
    });

    expect(events.map((e) => e.id)).toEqual(["e0", "e1"]);
    const params = new URL(String(fetchImpl.mock.calls[0][0])).searchParams;
    expect(params.get("classificationName")).toBe("music");
    expect(params.get("geoPoint")).toBe("9q8yy");
    expect(params.get("startDateTime")).toBe("2026-12-05T00:00:00Z");
  });

  it("reports a rejected key without echoing it", async () => {
    const fetchImpl = vi.fn(async () => new Response("Invalid ApiKey", { status: 401 }));
    const call = fetchTicketmasterMusic({
      apiKey: "secret-key-123",
      geoPoint: "9q8yy",
      radiusMiles: 40,
      from: new Date(),
      to: new Date(),
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(call).rejects.toThrow(/rejected the API key/);
    await expect(call).rejects.not.toThrow(/secret-key-123/);
  });
});
