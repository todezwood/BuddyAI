// The events.source column is plain text in the database (no CHECK), so adding an id here needs
// no migration.
export type EventSource =
  | "luma"
  | "partiful"
  | "manual"
  | "resident_advisor"
  | "ticketmaster"
  | FeedSourceId;

// Sources pulled into the events table by src/lib/sources/feeds.
export type FeedSourceId =
  | "seatgeek"
  | "alamo_new_mission"
  | "fort_mason"
  | "sf_botanical_garden"
  | "jcc_sf"
  | "sffilm"
  | "ucsf"
  | "stanford"
  | "jambase";

export const SOURCE_NAMES: Record<string, string> = {
  resident_advisor: "Resident Advisor",
  ticketmaster: "Ticketmaster",
  luma: "Luma",
  partiful: "Partiful",
  seatgeek: "SeatGeek",
  alamo_new_mission: "Alamo Drafthouse",
  fort_mason: "Fort Mason Center",
  sf_botanical_garden: "SF Botanical Garden",
  jcc_sf: "JCCSF",
  sffilm: "SFFILM",
  ucsf: "UCSF",
  stanford: "Stanford",
  jambase: "JamBase",
};

// On a saved event that was cancelled, postponed or taken down. Rows are never deleted (plans point
// at them), so this hides one from searches instead.
export const UNAVAILABLE_TAG = "unavailable";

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
