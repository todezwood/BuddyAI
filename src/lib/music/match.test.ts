import { describe, expect, it } from "vitest";
import fixture from "../../../data/fixtures/ra-sf.json";
import { normalizeRaEvent, type RaEvent } from "../events/ra";
import type { MusicEvent } from "../events/types";
import { lineupCandidates, matchArtistEvents, normalizeArtistName } from "./match";
import { mergeTaste, type TasteArtist } from "./taste";

function artist(name: string, weight = 1): TasteArtist {
  return { spotifyId: `sp-${name}`, name, imageUrl: null, genres: [], weight, sources: ["short_term"] };
}

function show(id: string, lineup: string[], startAt = "2027-01-10T05:00:00.000Z"): MusicEvent {
  return {
    source: "ticketmaster",
    externalId: `tm:${id}`,
    title: lineup.join(", "),
    url: `https://example.com/${id}`,
    startAt,
    endAt: null,
    timezone: "America/Los_Angeles",
    venue: null,
    neighborhood: null,
    priceCents: null,
    soldOut: false,
    coverUrl: null,
    tags: ["music"],
    lineup,
  };
}

describe("normalizeArtistName", () => {
  it("ignores case, accents, punctuation, a leading 'The' and annotations", () => {
    expect(normalizeArtistName("The Black Keys")).toBe("black keys");
    expect(normalizeArtistName("Beyoncé")).toBe("beyonce");
    expect(normalizeArtistName("Marten Hørger")).toBe("marten horger");
    expect(normalizeArtistName("Disclosure (DJ Set)")).toBe("disclosure");
    expect(normalizeArtistName("Simon & Garfunkel")).toBe("simon and garfunkel");
    expect(normalizeArtistName("Mount Kimbie [UK]")).toBe("mount kimbie");
  });
});

describe("lineupCandidates", () => {
  it("splits shared billings but keeps the whole entry", () => {
    expect(lineupCandidates("Ben UFO b2b Joy Orbison")).toEqual(["Ben UFO b2b Joy Orbison", "Ben UFO", "Joy Orbison"]);
    expect(lineupCandidates("Fred again.. x Skrillex")).toContain("Skrillex");
    expect(lineupCandidates("Simon & Garfunkel")).toContain("Simon & Garfunkel");
  });
});

describe("matchArtistEvents", () => {
  it("finds shows by exact name, including b2b sets, and ranks by taste weight", () => {
    const taste = [artist("Joy Orbison", 2), artist("The Black Keys", 1), artist("Nobody Touring", 3)];
    const events = [
      show("a", ["Black Keys"]),
      show("b", ["Ben UFO b2b Joy Orbison"]),
      show("c", ["Some Other Act"]),
    ];
    const result = matchArtistEvents(taste, events);
    expect(result.map((m) => m.event.externalId)).toEqual(["tm:b", "tm:a"]);
    expect(result[0].matchedArtists.map((a) => a.name)).toEqual(["Joy Orbison"]);
  });

  it("never matches on a partial name", () => {
    const result = matchArtistEvents([artist("Kim")], [show("a", ["Kim Gordon"]), show("b", ["Mount Kimbie"])]);
    expect(result).toEqual([]);
  });

  it("boosts headliners over openers", () => {
    const taste = [artist("Alpha"), artist("Beta")];
    const result = matchArtistEvents(taste, [show("opener", ["Gamma", "Alpha"]), show("headline", ["Beta", "Gamma"])]);
    expect(result[0].event.externalId).toBe("tm:headline");
  });

  it("matches against the real RA capture", () => {
    const events = (fixture.listings as RaEvent[]).map((l) => normalizeRaEvent(l));
    const someone = events[1].lineup[0];
    const result = matchArtistEvents([artist(someone.toUpperCase())], events);
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].event.lineup).toContain(someone);
  });
});

describe("mergeTaste", () => {
  it("de-duplicates across lists and weights recent, high-ranked artists higher", () => {
    const merged = mergeTaste([
      { source: "short_term", artists: [{ id: "1", name: "Recent Fave" }, { id: "2", name: "Old Fave" }] },
      { source: "long_term", artists: [{ id: "2", name: "Old Fave", images: [{ url: "https://i/2.jpg" }] }] },
      { source: "followed", artists: [{ id: "3", name: "Followed Only" }, { id: "1", name: "Recent Fave" }] },
    ]);
    expect(merged.map((a) => a.spotifyId)).toEqual(["1", "2", "3"]);
    expect(merged[1]).toMatchObject({ imageUrl: "https://i/2.jpg", sources: ["short_term", "long_term"] });
    expect(merged.find((a) => a.spotifyId === "3")?.weight).toBe(0.3);
  });
});
