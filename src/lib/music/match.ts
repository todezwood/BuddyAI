import type { MusicEvent } from "../events/types";
import type { TasteArtist } from "./taste";

// Letters NFKD doesn't decompose into ASCII.
const SPECIAL: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", þ: "th", ð: "d" };

export function normalizeArtistName(name: string): string {
  let s = name.toLowerCase();
  s = s.replace(/[øæœßłđþð]/g, (c) => SPECIAL[c] ?? c);
  s = s.normalize("NFKD").replace(/\p{M}/gu, "");
  // "(live)", "(DJ set)", "[US]" and similar annotations aren't part of the name.
  s = s.replace(/[([][^)\]]*[)\]]/g, " ");
  s = s.replace(/&/g, " and ");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  s = s.replace(/^the /, "");
  return s;
}

// Split shared billings ("A b2b B", "A & B", "A x B", "A feat. B") into names. The whole
// entry is kept too, so real names containing "&" ("Simon & Garfunkel") still match.
export function lineupCandidates(entry: string): string[] {
  const parts = entry
    .split(/\s+(?:b2b|b3b|vs\.?|x|feat\.?|ft\.?)\s+|\s*[&,/+]\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return [...new Set([entry, ...parts])];
}

export type ArtistEventMatch = {
  event: MusicEvent;
  matchedArtists: TasteArtist[];
  score: number;
};

// Exact matches on normalized names only: a wrong pitch ("you love X!" when it's a
// different X) is worse than a missed show.
export function matchArtistEvents(taste: TasteArtist[], events: MusicEvent[]): ArtistEventMatch[] {
  const byName = new Map<string, TasteArtist>();
  for (const artist of taste) {
    const key = normalizeArtistName(artist.name);
    if (key.length >= 2 && !byName.has(key)) byName.set(key, artist);
  }

  const matches: ArtistEventMatch[] = [];
  for (const event of events) {
    const found = new Map<string, TasteArtist>();
    let headliner = false;
    event.lineup.forEach((entry, i) => {
      for (const candidate of lineupCandidates(entry)) {
        const artist = byName.get(normalizeArtistName(candidate));
        if (artist && !found.has(artist.spotifyId)) {
          found.set(artist.spotifyId, artist);
          if (i === 0) headliner = true;
        }
      }
    });
    if (!found.size) continue;
    const matchedArtists = [...found.values()].sort((a, b) => b.weight - a.weight);
    const score = matchedArtists.reduce((sum, a) => sum + a.weight, 0) * (headliner ? 1.25 : 1);
    matches.push({ event, matchedArtists, score: Math.round(score * 1000) / 1000 });
  }
  return matches.sort((a, b) => b.score - a.score || a.event.startAt.localeCompare(b.event.startAt));
}
