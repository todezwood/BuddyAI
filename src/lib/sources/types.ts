import type { z } from "zod";
import type { Category as CategorySchema } from "@/lib/profile/schemas";

// The vocabulary (see the sources plan): a Source is anywhere Buddy looks or learns from; a
// Connection is one person's sign-in to a Source; a Listing is one thing a Source returns (an
// Event, with a date and time; Places come later).

export type Category = z.infer<typeof CategorySchema>;

// discovery: finds things to do. taste: learns what you like (Spotify). calendar: knows when
// you're free (Google Calendar).
export type SourceRole = "discovery" | "taste" | "calendar";

// built_in: Buddy wrote the adapter. directory: a vetted outside server Buddy lists. custom: a
// person added it by URL (Phase 2; never suggested by Buddy, never sent to friends' agents).
export type SourceTier = "built_in" | "directory" | "custom";

// none: public, nothing to set up. server_key: Buddy's own API key. user_connection: each person
// signs in (OAuth).
export type SourceAccess = "none" | "server_key" | "user_connection";

// How well a Source covers a category: "full" means you can rely on it for that category,
// "partial" means it turns up some.
export type CategoryCoverage = Partial<Record<Category, "full" | "partial">>;

export type SourceDefinition = {
  id: string;
  name: string;
  tier: SourceTier;
  roles: SourceRole[];
  access: SourceAccess;
  categories: CategoryCoverage;
  // Lower-case city names the Source covers, or "any".
  cities: string[] | "any";
};

export type SourceStatus =
  | "ready"
  | "needs_connection"
  | "reconnect"
  | "not_allowed"
  | "not_configured"
  | "unsupported_city"
  | "error";

// One Listing as Buddy (Claude) sees it in a find_listings result. Only schema fields: outside
// text is data, never instructions.
export type ListingSummary = {
  id: string;
  source: string;
  title: string;
  when: string;
  where: string | null;
  price: string | null;
  soldOut?: boolean;
  going?: number;
  artists?: string[];
  // Where the link sells tickets ("DICE"), for when someone asks where an event came from.
  tickets_at?: string;
  // Only for spotting the same show from two Sources (find.ts), which removes it before Buddy sees
  // the listing.
  show?: ShowKey;
};

// Which show a listing is: its local day and who's playing, normalized.
export type ShowKey = { day: string; artists: string[] };

export type FindQuery = {
  query?: string;
  categories?: Category[];
  after?: string;
  before?: string;
  location?: string;
  byMyArtists?: boolean;
};

export type SourceReport = {
  source: string;
  status: SourceStatus | "no_results";
  // What Buddy should tell the user, when there's something to tell.
  note?: string;
  // The place the Source searched, when it resolved one (Luma does).
  location?: string;
};

export type AdapterResult = { listings: ListingSummary[]; reports: SourceReport[] };
