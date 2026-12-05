export type EventSource = "luma" | "partiful" | "manual" | "resident_advisor" | "ticketmaster";

export const SOURCE_NAMES: Record<string, string> = {
  resident_advisor: "Resident Advisor",
  ticketmaster: "Ticketmaster",
  luma: "Luma",
  partiful: "Partiful",
};

export type NormalizedEvent = {
  source: EventSource;
  externalId: string;
  title: string;
  url: string;
  startAt: string;
  endAt: string | null;
  timezone: string | null;
  venue: string | null;
  neighborhood: string | null;
  // null = unknown, 0 = free
  priceCents: number | null;
  soldOut: boolean;
  coverUrl: string | null;
  tags: string[];
};

// A show with a known lineup (Resident Advisor, Ticketmaster), matched against the
// user's Spotify artists.
export type MusicEvent = NormalizedEvent & { lineup: string[] };
