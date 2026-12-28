import { dayKey } from "@/app/_components/format";
import type { NormalizedEvent } from "@/lib/events/types";
import { lineupCandidates, normalizeArtistName } from "@/lib/music/match";
import type { ListingSummary, ShowKey } from "./types";

// The same concert is often on several Sources under different titles, and with doors on one and
// showtime on another. Same local day plus an artist in common is treated as the same show.

export function showKey(e: NormalizedEvent & { lineup?: string[] }): ShowKey | undefined {
  const artists = [...new Set((e.lineup ?? []).flatMap(lineupCandidates).map(normalizeArtistName).filter((n) => n.length >= 2))];
  return artists.length ? { day: dayKey(e.startAt, e.timezone), artists } : undefined;
}

export function sameShow(a: ShowKey | undefined, b: ShowKey | undefined) {
  return Boolean(a && b && a.day === b.day && a.artists.some((name) => b.artists.includes(name)));
}

// Where JamBase and another Source both found a show, the other's listing takes JamBase's place (it
// often has a price). It's swapped, not dropped, so the show can't fall out of the results.
export function preferOtherSources(lists: ListingSummary[][]): ListingSummary[][] {
  const others = lists.flat().filter((l) => l.source !== "jambase" && l.show);
  return lists.map((list) => list.map((l) => (l.source === "jambase" ? (others.find((o) => sameShow(o.show, l.show)) ?? l) : l)));
}
