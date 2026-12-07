import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { Db } from "@/lib/db";
import type { ChatUser } from "@/lib/chat/context";
import { CATEGORY_LIST } from "./coverage";
import { findListings } from "./find";
import { sourceName } from "./registry";

// Buddy's one discovery tool when SOURCES_V2 is on. Its description lists categories, never
// Source names, so adding a Source never changes the tool list (a change drops Claude's earlier
// thinking and the prompt cache). Outside text comes back as data fields only.

export const FIND_TOOL = "find_listings";
export const LISTING_CARDS_TOOL = "show_listing_cards";
export const MAX_LISTING_CARDS = 4;

export function sourcesV2Enabled() {
  return process.env.SOURCES_V2 === "1";
}

export const FindInput = z
  .object({
    query: z.string().trim().min(1).max(200).optional(),
    categories: z.array(z.enum(CATEGORY_LIST as [string, ...string[]])).max(5).optional(),
    location: z.string().trim().min(1).max(200).optional(),
    after: z.iso.datetime({ offset: true }).optional(),
    before: z.iso.datetime({ offset: true }).optional(),
    by_my_artists: z.boolean().optional(),
  })
  .refine((v) => v.by_my_artists || v.query, { message: "Give a query, or set by_my_artists" });

export const ListingCardsInput = z.object({ listing_ids: z.array(z.string().min(1)).min(1).max(MAX_LISTING_CARDS) });

export const FIND_TOOLS: BetaTool[] = [
  {
    name: FIND_TOOL,
    description:
      "Find upcoming things to do in the user's city: parties, club nights, concerts, sports games, movies and film screenings, tech meetups, food and drink events, art, theater and comedy, talks and classes, gardens and outdoor events, wellness and community events. Call it whenever the user asks what's on, wants ideas, or mentions an interest you could find something for; run several searches in one turn for different interests. Set by_my_artists to find events by artists they listen to on Spotify. Each result says which sources answered; if a source isn't connected, tell the user what the result says and use the rest. Returns listing ids for show_listing_cards.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: 'A short keyword search, e.g. "techno", "ramen", "gallery opening"' },
        categories: {
          type: "array",
          items: { type: "string", enum: CATEGORY_LIST },
          description: "Optional: only search sources that cover these categories",
        },
        location: { type: "string", description: "City to search. Defaults to the user's city." },
        after: { type: "string", description: "Only things starting after this time, ISO 8601 with offset, e.g. 2026-12-11T17:00:00-08:00" },
        before: { type: "string", description: "Only things starting before this time, ISO 8601 with offset" },
        by_my_artists: { type: "boolean", description: "Find events by artists the user listens to on Spotify (no query needed)" },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: LISTING_CARDS_TOOL,
    description: `Show listings to the user as cards with the date, place, price and a link to RSVP or buy tickets. Use this for the ones you recommend (at most ${MAX_LISTING_CARDS}), with ids from find_listings results in this conversation, then add a short note on why each fits.`,
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        listing_ids: { type: "array", items: { type: "string" }, description: "Listing ids from earlier find_listings results" },
      },
      required: ["listing_ids"],
      additionalProperties: false,
    },
  },
];

export function findToolStatus(input: unknown) {
  const parsed = FindInput.safeParse(input);
  if (parsed.success && parsed.data.by_my_artists) return "Checking who's playing near you…";
  return parsed.success && parsed.data.query ? `Looking for “${parsed.data.query}”…` : "Looking around…";
}

export async function runFindTool(db: Db, user: ChatUser, input: unknown): Promise<{ content: string; isError?: boolean }> {
  const parsed = FindInput.safeParse(input);
  if (!parsed.success) return { content: `Invalid input: ${z.prettifyError(parsed.error)}`, isError: true };
  const q = parsed.data;
  const result = await findListings(
    { db, user },
    {
      query: q.query,
      categories: q.categories as never,
      location: q.location,
      after: q.after,
      before: q.before,
      byMyArtists: q.by_my_artists,
    },
  );
  // Statuses the user can't act on (no API key yet, a city a source doesn't cover, nothing
  // matched) are left out unless they carry a note, so Buddy doesn't list a dozen sources on every
  // search.
  const sources = result.reports
    .filter((r) => r.note || (r.status !== "not_configured" && r.status !== "unsupported_city" && r.status !== "no_results"))
    .map((r) => ({ source: sourceName(r.source), status: r.status, note: r.note, location: r.location }));
  return {
    content: JSON.stringify({
      listings: result.listings.map((l) => ({ ...l, source: sourceName(l.source) })),
      sources,
      ...(result.gaps.length
        ? { cant_search_yet: result.gaps, note: "No source covers these categories yet. Say so plainly; don't invent options." }
        : {}),
    }),
  };
}
