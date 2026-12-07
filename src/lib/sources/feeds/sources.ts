import type { FeedSourceId } from "@/lib/events/types";
import type { SourceDefinition } from "../types";

// The Sources Buddy pulls into its events table on a schedule (src/lib/sources/feeds). Metadata
// only, safe to import anywhere. Each was checked on 2026-12-06: robots.txt allows the exact
// endpoint for Buddy's user agent, and it answers with dated events.

export type SeatGeekArea = { lat: number; lon: number; rangeMiles: number };

const BAY_AREA: SeatGeekArea = { lat: 37.7749, lon: -122.4194, rangeMiles: 20 };
// One pull covers the whole Bay Area, so every city here shares it.
export const SG_AREAS: Record<string, SeatGeekArea> = { "san francisco": BAY_AREA, oakland: BAY_AREA, berkeley: BAY_AREA };

type FeedSource = SourceDefinition & { id: FeedSourceId; refreshHours: number };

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
];
