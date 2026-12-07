import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { runPlacesTool, searchGooglePlaces } from "./google";
import { directionsUrl, placeName, sourcesForReply, storablePlaceTurns, type PlaceSource } from "./sources";
import { visibleItems } from "@/lib/chat/history";
import { chatTools } from "@/lib/chat/tools";
import { systemPrompt } from "@/lib/chat/engine";

// Google is never called: every search goes to a fake fetch that answers like
// mapstools.googleapis.com/v1:searchText did on 2026-12-07.

const cuckoo = { id: "ChIJp1DjC0N-j4AR06GEFpyB_Hw", title: "The Royal Cuckoo - Google Maps", url: "https://maps.google.com/maps?cid=9006215862226821587" };
const wildhawk = { id: "ChIJLzti4zx-j4ARSTSva-rcViw", title: "Wildhawk - Google Maps", url: "https://maps.google.com/maps?cid=3194983885053047881" };

function googlePlace(source: PlaceSource) {
  return {
    place: `places/${source.id}`,
    id: source.id,
    location: { latitude: 37.75, longitude: -122.42 },
    googleMapsLinks: { placeUrl: source.url, directionsUrl: "https://www.google.com/maps/dir//x" },
    attribution: { title: source.title, url: source.url },
  };
}

const SUMMARY = "**The Royal Cuckoo** [0] (4.6★ (517) · 3202 Mission St) is a cozy cocktail bar. **Wildhawk** [1] (4.4★) is dark and dramatic.";

function googleAnswer(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

const env = { ...process.env };
beforeEach(() => {
  process.env.SOURCES_V2 = "1";
  process.env.GOOGLE_MAPS_API_KEY = "test-key";
  delete process.env.GOOGLE_PLACES_DAILY_CAP;
});
afterEach(() => {
  process.env = { ...env };
});

async function setup() {
  const db = await createTestDb();
  const [alex] = await db.insert(schema.users).values({ email: "alex@example.com", name: "Alex" }).returning();
  return { db, user: { id: alex.id, name: "Alex", city: "San Francisco, CA" } };
}

describe("searchGooglePlaces", () => {
  it("keeps Google's summary and each place's id, title and link, and drops anything malformed", async () => {
    const fetchImpl = googleAnswer({
      summary: SUMMARY,
      places: [googlePlace(cuckoo), { id: "bad id!", attribution: { title: "x", url: "https://a.b" } }, { ...googlePlace(wildhawk), attribution: { title: "Wildhawk", url: "http://insecure" } }],
    });
    const result = await searchGooglePlaces("cocktail bar in the Mission", { apiKey: "k", fetchImpl });
    expect(result).toEqual({ summary: SUMMARY, sources: [cuckoo] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://mapstools.googleapis.com/v1:searchText");
    expect((init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("k");
    // Essentials only: five results, no extended details.
    expect(JSON.parse(String(init.body))).toEqual({ textQuery: "cocktail bar in the Mission", pageSize: 5 });
  });
});

describe("find_places", () => {
  it("searches in the user's city and gives Buddy the summary and sources", async () => {
    const { db, user } = await setup();
    const fetchImpl = googleAnswer({ summary: SUMMARY, places: [googlePlace(cuckoo), googlePlace(wildhawk)] });
    const result = await runPlacesTool(db, user, { query: "cozy cocktail bar" }, { fetchImpl });
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)).textQuery).toBe("cozy cocktail bar in San Francisco, CA");
    const content = JSON.parse(result.content);
    expect(content.summary).toBe(SUMMARY);
    expect(content.sources).toEqual([cuckoo, wildhawk]);
    expect(result.places).toEqual([cuckoo, wildhawk]);
    // Coordinates never reach Buddy or the history.
    expect(result.content).not.toContain("latitude");
  });

  it("says plainly when place search isn't set up, without the key or with SOURCES_V2 off", async () => {
    const { db, user } = await setup();
    delete process.env.GOOGLE_MAPS_API_KEY;
    const fetchImpl = googleAnswer({});
    const result = await runPlacesTool(db, user, { query: "ramen" }, { fetchImpl });
    expect(result.content).toMatch(/isn't set up/);
    process.env.GOOGLE_MAPS_API_KEY = "test-key";
    delete process.env.SOURCES_V2;
    expect((await runPlacesTool(db, user, { query: "ramen" }, { fetchImpl })).content).toMatch(/isn't set up/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stops before Google's limit: the shared daily cap, then each person's own", async () => {
    const { db, user } = await setup();
    process.env.GOOGLE_PLACES_DAILY_CAP = "2";
    const fetchImpl = googleAnswer({ summary: SUMMARY, places: [googlePlace(cuckoo)] });
    const now = new Date("2026-12-07T20:00:00Z");
    await runPlacesTool(db, user, { query: "a" }, { fetchImpl, now });
    await runPlacesTool(db, user, { query: "b" }, { fetchImpl, now });
    const third = await runPlacesTool(db, user, { query: "c" }, { fetchImpl, now });
    expect(third.content).toMatch(/used up for today/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // A new day starts fresh.
    await runPlacesTool(db, user, { query: "d" }, { fetchImpl, now: new Date("2026-12-08T20:00:00Z") });
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    delete process.env.GOOGLE_PLACES_DAILY_CAP;
    const day = new Date("2026-12-09T20:00:00Z");
    for (let i = 0; i < 25; i++) await runPlacesTool(db, user, { query: `q${i}` }, { fetchImpl, now: day });
    expect((await runPlacesTool(db, user, { query: "one more" }, { fetchImpl, now: day })).content).toMatch(/used up for today/);
  });

  it("never charges a refused search to the shared allowance", async () => {
    const { db, user } = await setup();
    const [sam] = await db.insert(schema.users).values({ email: "sam@example.com", name: "Sam" }).returning();
    process.env.GOOGLE_PLACES_DAILY_CAP = "30";
    const fetchImpl = googleAnswer({ summary: SUMMARY, places: [googlePlace(cuckoo)] });
    const now = new Date("2026-12-07T20:00:00Z");
    // Alex uses their 25, then keeps trying.
    for (let i = 0; i < 40; i++) await runPlacesTool(db, user, { query: `q${i}` }, { fetchImpl, now });
    expect(fetchImpl).toHaveBeenCalledTimes(25);
    // Sam still has the 5 left.
    const samResult = await runPlacesTool(db, { id: sam.id, name: "Sam", city: "San Francisco, CA" }, { query: "ramen" }, { fetchImpl, now });
    expect(samResult.places).toEqual([cuckoo]);
  });

  it("lets parallel searches past the shared cap only up to the cap", async () => {
    const { db, user } = await setup();
    process.env.GOOGLE_PLACES_DAILY_CAP = "3";
    const fetchImpl = googleAnswer({ summary: SUMMARY, places: [googlePlace(cuckoo)] });
    const now = new Date("2026-12-07T20:00:00Z");
    await Promise.all(Array.from({ length: 8 }, (_, i) => runPlacesTool(db, user, { query: `q${i}` }, { fetchImpl, now })));
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("uses the default cap when the setting is blank", async () => {
    const { db, user } = await setup();
    process.env.GOOGLE_PLACES_DAILY_CAP = "";
    const fetchImpl = googleAnswer({ summary: SUMMARY, places: [googlePlace(cuckoo)] });
    expect((await runPlacesTool(db, user, { query: "a" }, { fetchImpl })).places).toEqual([cuckoo]);
  });

  it("treats Google's own limit like ours, and any other failure as a try-again", async () => {
    const { db, user } = await setup();
    const limited = await runPlacesTool(db, user, { query: "ramen" }, { fetchImpl: googleAnswer({ error: {} }, 429) });
    expect(limited.content).toMatch(/used up for today/);
    const failed = await runPlacesTool(db, user, { query: "ramen" }, { fetchImpl: googleAnswer({ error: {} }, 500) });
    expect(failed.content).toMatch(/didn't answer/);
    expect(failed.places).toBeUndefined();
  });

  it("refuses bad input", async () => {
    const { db, user } = await setup();
    expect((await runPlacesTool(db, user, { query: "" })).isError).toBe(true);
  });
});

describe("Google Maps sources under a reply", () => {
  it("lists the places the reply names, or all of them if it names none", () => {
    expect(placeName(cuckoo.title)).toBe("The Royal Cuckoo");
    expect(sourcesForReply([cuckoo, wildhawk], "Try Wildhawk for a date night.")).toEqual([wildhawk]);
    // "the" and curly apostrophes don't matter.
    expect(sourcesForReply([cuckoo, wildhawk, cuckoo], "Royal Cuckoo’s pews are great")).toEqual([cuckoo]);
    expect(sourcesForReply([cuckoo, wildhawk], "A couple of good bars nearby.")).toEqual([cuckoo, wildhawk]);
    expect(sourcesForReply([], "Wildhawk")).toEqual([]);
    // A follow-up that names a place found in an earlier round still gets its source; one that
    // names none gets no fallback from earlier rounds.
    expect(sourcesForReply([], "Let's do Wildhawk then.", [cuckoo, wildhawk])).toEqual([wildhawk]);
    expect(sourcesForReply([], "Sounds good!", [cuckoo, wildhawk])).toEqual([]);
  });

  it("matches whole names only, and prefers this round's record for a place", () => {
    const mill = { id: "m1", title: "The Mill - Google Maps", url: "https://maps.google.com/maps?cid=7" };
    expect(sourcesForReply([], "Camille is on the plan.", [mill])).toEqual([]);
    expect(sourcesForReply([], "Coffee at The Mill?", [mill])).toEqual([mill]);
    expect(sourcesForReply([], "Mill (on Divisadero) opens at 7.", [mill])).toEqual([mill]);
    const renamed = { ...cuckoo, title: "Royal Cuckoo Organ Lounge - Google Maps" };
    const park = { id: "p9", title: "Dolores Park - Google Maps", url: "https://maps.google.com/maps?cid=9" };
    expect(sourcesForReply([renamed, park], "Royal Cuckoo Organ Lounge, then Dolores Park.", [cuckoo])).toEqual([renamed, park]);
  });

  it("links directions by place id", () => {
    const url = new URL(directionsUrl(wildhawk));
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(url.searchParams.get("destination_place_id")).toBe(wildhawk.id);
    expect(url.searchParams.get("destination")).toBe("Wildhawk");
  });
});

const fullResult = JSON.stringify({ summary: SUMMARY, sources: [cuckoo, wildhawk], note: "From Google Maps" });
const round: BetaMessageParam[] = [
  { role: "user", content: "cozy bar for Friday?" },
  { role: "assistant", content: [{ type: "tool_use", id: "p1", name: "find_places", input: { query: "cozy bar" } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "p1", content: fullResult }] },
  { role: "assistant", content: [{ type: "text", text: "Wildhawk is dark and cozy, great for Friday." }] },
];

describe("what's stored", () => {
  it("keeps only the sources from a find_places result", () => {
    const stored = storablePlaceTurns(round);
    const result = (stored[2].content as { content: string }[])[0].content;
    expect(JSON.parse(result).sources).toEqual([cuckoo, wildhawk]);
    expect(result).not.toContain("4.6");
    expect(result).not.toContain("Mission St");
    // Everything else is untouched.
    expect(stored[0]).toBe(round[0]);
    expect(stored[3]).toBe(round[3]);
    const noPlaces: BetaMessageParam[] = [{ role: "user", content: "hi" }];
    expect(storablePlaceTurns(noPlaces)).toBe(noPlaces);
  });

  it("shows the same sources after a reload, after the reply and before the next message", () => {
    const history = [...storablePlaceTurns(round), { role: "user", content: "and food?" } as BetaMessageParam];
    expect(visibleItems(history, new Map())).toEqual([
      { kind: "user", text: "cozy bar for Friday?" },
      { kind: "buddy", text: "Wildhawk is dark and cozy, great for Friday." },
      { kind: "places", places: [wildhawk] },
      { kind: "user", text: "and food?" },
    ]);
  });

  it("keeps the source for a follow-up that names an earlier place, after a reload", () => {
    const history: BetaMessageParam[] = [
      ...storablePlaceTurns(round),
      { role: "user", content: "plan drinks there with Ana" },
      { role: "assistant", content: [{ type: "text", text: "Drinks at Wildhawk with Ana, got it." }] },
    ];
    expect(visibleItems(history, new Map()).slice(-2)).toEqual([
      { kind: "buddy", text: "Drinks at Wildhawk with Ana, got it." },
      { kind: "places", places: [wildhawk] },
    ]);
  });
});

describe("find_places in the tool list", () => {
  it("is offered only with SOURCES_V2 on and a Google Maps key set", () => {
    delete process.env.SOURCES_V2;
    expect(chatTools().map((t) => t.name)).not.toContain("find_places");
    process.env.SOURCES_V2 = "1";
    expect(chatTools().map((t) => t.name)).toContain("find_places");
    expect(systemPrompt()).toContain("find_places");
    delete process.env.GOOGLE_MAPS_API_KEY;
    expect(chatTools().map((t) => t.name)).not.toContain("find_places");
    expect(systemPrompt()).not.toContain("find_places");
  });
});
