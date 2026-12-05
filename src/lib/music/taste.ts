export type SpotifyArtist = {
  id: string;
  name: string;
  images?: { url: string; width?: number | null }[];
  // Deprecated by Spotify (Feb 2026); may be empty.
  genres?: string[];
};

export type TasteSource = "short_term" | "medium_term" | "long_term" | "followed";

export type TasteArtist = {
  spotifyId: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
  // Higher = listens more / more recently. Sum over the lists the artist appears in.
  weight: number;
  sources: TasteSource[];
};

const SOURCE_WEIGHT: Record<TasteSource, number> = {
  short_term: 1, // ~4 weeks
  medium_term: 0.8, // ~6 months
  long_term: 0.6, // ~1 year
  followed: 0.3,
};

// Merge ranked top-artist lists and followed artists into one weighted, de-duplicated list.
export function mergeTaste(lists: { source: TasteSource; artists: SpotifyArtist[] }[]): TasteArtist[] {
  const byId = new Map<string, TasteArtist>();
  for (const { source, artists } of lists) {
    artists.forEach((artist, rank) => {
      // Top lists are ranked: #1 counts fully, the last entry about a fifth. Follows are flat.
      const rankFactor = source === "followed" ? 1 : 1 - (rank / Math.max(artists.length, 1)) * 0.8;
      const add = SOURCE_WEIGHT[source] * rankFactor;
      const existing = byId.get(artist.id);
      if (existing) {
        existing.weight += add;
        if (!existing.sources.includes(source)) existing.sources.push(source);
        if (!existing.imageUrl) existing.imageUrl = artist.images?.[0]?.url ?? null;
        if (!existing.genres.length && artist.genres?.length) existing.genres = artist.genres;
      } else {
        byId.set(artist.id, {
          spotifyId: artist.id,
          name: artist.name,
          imageUrl: artist.images?.[0]?.url ?? null,
          genres: artist.genres ?? [],
          weight: add,
          sources: [source],
        });
      }
    });
  }
  return [...byId.values()]
    .map((a) => ({ ...a, weight: Math.round(a.weight * 1000) / 1000 }))
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
}
