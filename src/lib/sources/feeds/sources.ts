import type { FeedSourceId } from "@/lib/events/types";
import type { SourceDefinition } from "../types";

// The Sources Buddy pulls into its events table on a schedule (src/lib/sources/feeds). Metadata
// only, safe to import anywhere. Checked on 2026-12-06:
// - SeatGeek: a keyed API Buddy signed up for (its robots.txt is for crawlers, not API clients).
// - Alamo Drafthouse: the undocumented JSON its own site loads; robots.txt allows it, terms unread
//   (the same standing as Resident Advisor: fine for the prototype, ask before a real launch).
// - JamBase: a keyed API Buddy signed up for; its terms ask for the credit in events/links.ts.
// - The rest: public APIs of The Events Calendar and Localist; robots.txt allows each endpoint.

export type SeatGeekArea = { lat: number; lon: number; rangeMiles: number };

const BAY_AREA: SeatGeekArea = { lat: 37.7749, lon: -122.4194, rangeMiles: 20 };
// One pull covers the whole Bay Area, so every city here shares it.
export const SG_AREAS: Record<string, SeatGeekArea> = { "san francisco": BAY_AREA, oakland: BAY_AREA, berkeley: BAY_AREA };

type FeedSource = SourceDefinition & { id: FeedSourceId; refreshHours: number; maxPullsPerDay?: number };

const SF = ["san francisco"];

export const FEED_SOURCES: FeedSource[] = [
  {
    id: "seatgeek",
    name: "SeatGeek",
    tier: "built_in",
    roles: ["discovery"],
    access: "server_key",
    categories: { sports: "full", music: "partial", arts: "partial" },
    cities: Object.keys(SG_AREAS),
    refreshHours: 12,
  },
  {
    id: "alamo_new_mission",
    name: "Alamo Drafthouse",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { film: "full" },
    cities: SF,
    refreshHours: 12,
  },
  {
    id: "fort_mason",
    name: "Fort Mason Center",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { arts: "partial", food: "partial", community: "partial", learning: "partial" },
    cities: SF,
    refreshHours: 24,
  },
  {
    id: "sf_botanical_garden",
    name: "SF Botanical Garden",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { outdoors: "partial", learning: "partial" },
    cities: SF,
    refreshHours: 24,
  },
  {
    id: "jcc_sf",
    name: "JCCSF",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { community: "partial", learning: "partial", film: "partial" },
    cities: SF,
    refreshHours: 24,
  },
  {
    id: "sffilm",
    name: "SFFILM",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { film: "partial" },
    cities: SF,
    refreshHours: 24,
  },
  {
    id: "ucsf",
    name: "UCSF",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { learning: "partial", fitness: "partial" },
    cities: SF,
    refreshHours: 24,
  },
  {
    id: "stanford",
    name: "Stanford",
    tier: "built_in",
    roles: ["discovery"],
    access: "none",
    categories: { learning: "partial", arts: "partial" },
    cities: ["palo alto", "stanford", "menlo park", "mountain view"],
    refreshHours: 24,
  },
  {
    id: "jambase",
    name: "JamBase",
    tier: "built_in",
    roles: ["discovery"],
    access: "server_key",
    categories: { music: "partial", nightlife: "partial" },
    cities: Object.keys(SG_AREAS),
    refreshHours: 24,
    // Its calls cost money past a monthly quota: 3 pulls of at most 8 pages stay under it even if
    // every one fails and is retried.
    maxPullsPerDay: 3,
  },
];
