import { RA_AREAS } from "@/lib/events/ra";
import { TM_CITIES } from "@/lib/events/ticketmaster";
import { FEED_SOURCES } from "./feeds/sources";
import type { SourceDefinition } from "./types";

// Every Source Buddy knows, in one place. Metadata only: what each Source is, what it covers
// and how it's reached. The code that searches a Source lives in adapters.ts, so this file is
// safe to import anywhere (the Profile page, the coverage report).
export const SOURCES: SourceDefinition[] = [
  {
    id: "luma",
    name: "Luma",
    tier: "built_in",
    roles: ["discovery"],
    access: "user_connection",
    categories: {
      tech: "full",
      community: "full",
      nightlife: "full",
      music: "partial",
      food: "partial",
      drinks: "partial",
      arts: "partial",
      learning: "partial",
      fashion: "partial",
      fitness: "partial",
    },
    cities: "any",
  },
  {
    id: "resident_advisor",
    name: "Resident Advisor",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { music: "full", nightlife: "full" },
    cities: Object.keys(RA_AREAS),
  },
  {
    id: "ticketmaster",
    name: "Ticketmaster",
    tier: "built_in",
    roles: ["discovery"],
    access: "server_key",
    // Only music is pulled today (see events/ticketmaster.ts).
    categories: { music: "full" },
    cities: Object.keys(TM_CITIES),
  },
  {
    id: "spotify",
    name: "Spotify",
    tier: "built_in",
    roles: ["taste"],
    access: "user_connection",
    categories: {},
    cities: "any",
  },
  {
    id: "google_calendar",
    name: "Google Calendar",
    tier: "built_in",
    roles: ["calendar"],
    access: "user_connection",
    categories: {},
    cities: "any",
  },
  // Pulled on a schedule into the events table: SeatGeek, Alamo Drafthouse, venue and campus
  // calendars (feeds/sources.ts).
  ...FEED_SOURCES,
];

const BY_ID = new Map(SOURCES.map((s) => [s.id, s]));

export function getSource(id: string) {
  return BY_ID.get(id) ?? null;
}

// The display name for a source id, falling back to the id itself so an unknown id never
// breaks a card.
export function sourceName(id: string) {
  return BY_ID.get(id)?.name ?? id;
}

export function coversCity(source: SourceDefinition, city: string) {
  if (source.cities === "any") return true;
  return source.cities.includes(city.split(",")[0].trim().toLowerCase());
}
