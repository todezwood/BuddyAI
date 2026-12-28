import "server-only";
import type { FeedSourceId } from "@/lib/events/types";
import { fetchAlamoEvents } from "./alamo";
import { DEFAULT_TZ, type FeedEvent, type PullWindow } from "./common";
import type { FetchLike } from "./http";
import { fetchJamBaseEvents } from "./jambase";
import { fetchLocalistEvents } from "./localist";
import { fetchSeatGeekEvents } from "./seatgeek";
import { SG_AREAS } from "./sources";
import { fetchTribeEvents } from "./tribe";

// How each feed Source is pulled. A pull returns every upcoming event in the window; the search
// itself runs on the saved rows (feeds/adapter.ts).

export class FeedNotConfigured extends Error {
  name = "FeedNotConfigured";
}

// Whether a Source can run here at all (its key is set). Checked before any cached answer, so
// removing a key turns the Source off at once.
export function feedConfigured(id: FeedSourceId) {
  if (id === "seatgeek") return Boolean(process.env.SEATGEEK_CLIENT_ID);
  if (id === "jambase") return Boolean(process.env.JAMBASE_API_KEY?.trim());
  return true;
}

// save: keeps events before the pull ends. complete: every event the Source has was read, so saved
// ones that weren't among them are gone.
export type PullHooks = { save: (events: FeedEvent[]) => Promise<void>; complete: () => void };
export type Puller = (window: PullWindow, fetchImpl?: FetchLike, hooks?: PullHooks) => Promise<FeedEvent[]>;

const tribe =
  (source: FeedSourceId, baseUrl: string, tags: string[], options: { venue?: string; noQuery?: boolean } = {}): Puller =>
  (window, fetchImpl) =>
    fetchTribeEvents({ source, baseUrl, timeZone: DEFAULT_TZ, tags, ...options }, window, fetchImpl);

const localist = (source: FeedSourceId, baseUrl: string, tags: string[], audiences: string[]): Puller => (window, fetchImpl) =>
  fetchLocalistEvents({ source, baseUrl, timeZone: DEFAULT_TZ, tags, audiences }, window, fetchImpl);

export const PULLERS: Record<FeedSourceId, Puller> = {
  seatgeek: async (window, fetchImpl) => {
    const clientId = process.env.SEATGEEK_CLIENT_ID;
    if (!clientId) throw new FeedNotConfigured();
    return fetchSeatGeekEvents({ clientId, area: SG_AREAS["san francisco"], window, fetchImpl });
  },
  alamo_new_mission: (window, fetchImpl) =>
    fetchAlamoEvents({ source: "alamo_new_mission", market: "sf", cinemaSlug: "new-mission", venue: "Alamo Drafthouse New Mission" }, window, fetchImpl),
  fort_mason: tribe("fort_mason", "https://fortmason.org", [], { venue: "Fort Mason Center" }),
  // sfbg.org now redirects its API to Gardens of Golden Gate Park, which runs the garden.
  sf_botanical_garden: tribe("sf_botanical_garden", "https://gggp.org", ["outdoors", "garden", "nature"], { venue: "SF Botanical Garden" }),
  jcc_sf: tribe("jcc_sf", "https://www.jccsf.org", ["community"], { venue: "JCCSF", noQuery: true }),
  sffilm: tribe("sffilm", "https://sffilm.org", ["film", "movie", "screening"]),
  ucsf: localist("ucsf", "https://calendar.ucsf.edu", ["talk"], ["Local Community"]),
  stanford: localist("stanford", "https://events.stanford.edu", [], ["Everyone", "General Public"]),
  jambase: async (window, fetchImpl, hooks) => {
    const key = process.env.JAMBASE_API_KEY?.trim();
    if (!key) throw new FeedNotConfigured();
    return fetchJamBaseEvents({ key, area: SG_AREAS["san francisco"], window, fetchImpl, onPage: hooks?.save, onComplete: hooks?.complete });
  },
};
