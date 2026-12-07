import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db } from "@/lib/db";
import type { ChatUser } from "@/lib/chat/context";
import { readLimited } from "@/lib/http";
import { logError } from "@/lib/log";
import { sourcesV2Enabled } from "@/lib/sources/chat-tool";
import { PLACES_TOOL, type PlaceSource } from "./sources";

// Restaurants, bars, cafes, parks and other places, from Google Maps Experience agent tools
// (formerly Maps Grounding Lite): Google's own route for grounding an AI model in Maps data,
// usable with any model. The terms that shape this file:
// - Sources: every reply that uses a result shows its Google Maps links right after it
//   (sourcesForReply, the chat's sources row).
// - Storage: place ids may be kept; a grounded reply may stay in the chat history; Google's other
//   content isn't stored (storablePlaceTurns cuts each result down before a round is saved), and
//   nothing from here is written to the events table.
// - Cost: only Essentials options (page size ≤ 5, no extended details), and our own daily caps
//   below the key's limit. With a Maps Demo Key there's no billing account at all: past its daily
//   limit Google refuses calls until the next day and never charges.

const ENDPOINT = "https://mapstools.googleapis.com/v1:searchText";
const PAGE_SIZE = 5;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 512 * 1024;
const MAX_SUMMARY = 4000;
// Per person, so one chat can't use up everyone's searches.
const PER_USER_DAILY = 25;
// For everyone together. Below a Maps Demo Key's daily limit (Google doesn't publish it; reports
// say about 100 calls a day), so Buddy explains the limit itself instead of hitting Google's.
const DEFAULT_DAILY_CAP = 80;

export function placesEnabled() {
  return sourcesV2Enabled() && Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());
}

// GOOGLE_PLACES_DAILY_CAP overrides the shared cap; blank or not a whole number means the default.
function dailyCap() {
  const raw = process.env.GOOGLE_PLACES_DAILY_CAP?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_DAILY_CAP;
}

export const PlacesInput = z.object({
  query: z.string().trim().min(1).max(200),
  location: z.string().trim().min(1).max(200).optional(),
});

export const PLACES_TOOLS: BetaTool[] = [
  {
    name: PLACES_TOOL,
    description:
      "Find places in Google Maps: restaurants, bars, cafes, bakeries, parks, trails, museums, shops and other spots with no set date. Call it when the user wants somewhere to eat, drink or go, rather than a dated event (use find_listings for events). Returns Google's short summary of the best matches (rating, price, hours, what people say) and their names. The app shows Google Maps links under your reply for the places you name, so name places exactly as the result writes them and don't paste links or addresses.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: 'What to look for, e.g. "cozy cocktail bar", "ramen", "dog-friendly brunch"' },
        location: { type: "string", description: 'Neighborhood or city, e.g. "Mission, San Francisco". Defaults to the user\'s city.' },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

export function placesToolStatus(input: unknown) {
  const parsed = PlacesInput.safeParse(input);
  return parsed.success ? `Checking Google Maps for “${parsed.data.query}”…` : "Checking Google Maps…";
}

// Google's answer, kept only to the fields Buddy uses. Ids and links are checked so nothing odd
// reaches the page.
const Place = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,300}$/),
  attribution: z.object({ title: z.string().trim().min(1).max(200), url: z.url({ protocol: /^https$/ }).max(2000) }),
});
const SearchResponse = z.object({
  summary: z.string().optional(),
  places: z.array(z.unknown()).optional(),
});

export class PlacesQuotaError extends Error {}

export type PlacesResult = { summary: string; sources: PlaceSource[] };

export async function searchGooglePlaces(
  textQuery: string,
  { apiKey, fetchImpl = fetch }: { apiKey: string; fetchImpl?: typeof fetch },
): Promise<PlacesResult> {
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey },
    body: JSON.stringify({ textQuery, pageSize: PAGE_SIZE }),
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) throw new PlacesQuotaError("Google Maps daily limit reached");
  if (!res.ok) throw new Error(`Google Maps search failed: HTTP ${res.status}`);
  const raw = await readLimited(res.body, MAX_BYTES);
  if (!raw) throw new Error("Google Maps response too large");
  const body = SearchResponse.parse(JSON.parse(new TextDecoder().decode(raw)));
  const sources: PlaceSource[] = [];
  for (const item of body.places ?? []) {
    const place = Place.safeParse(item);
    if (place.success) sources.push({ id: place.data.id, title: place.data.attribution.title, url: place.data.attribution.url });
  }
  return { summary: (body.summary ?? "").slice(0, MAX_SUMMARY), sources };
}

// Counts one search against the caps. Returns which cap stops it, or null to go ahead. The two
// checks aren't one transaction, so a burst can pass the shared cap by a call or two; Google's
// own limit still holds, and Buddy handles that refusal the same way.
async function takePlacesQuota(db: Db, userId: string, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const counters = schema.usageCounters;
  const [all] = await db
    .select({ total: sql<number>`coalesce(sum(${counters.count}), 0)::int` })
    .from(counters)
    .where(and(eq(counters.kind, "places"), eq(counters.day, day)));
  if (Number(all?.total ?? 0) >= dailyCap()) return "everyone" as const;
  const [row] = await db
    .insert(counters)
    .values({ userId, kind: "places", day, count: 1 })
    .onConflictDoUpdate({ target: [counters.userId, counters.kind, counters.day], set: { count: sql`${counters.count} + 1` } })
    .returning({ count: counters.count });
  return row.count > PER_USER_DAILY ? ("you" as const) : null;
}

const RESTING =
  "Google Maps searches are used up for today, so places can't be looked up until tomorrow. Tell the user plainly, and offer events from find_listings instead. Don't name places from memory.";

export type PlacesOutcome = { content: string; isError?: boolean; places?: PlaceSource[] };

export async function runPlacesTool(
  db: Db,
  user: ChatUser,
  input: unknown,
  { fetchImpl, now }: { fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<PlacesOutcome> {
  const parsed = PlacesInput.safeParse(input);
  if (!parsed.success) return { content: `Invalid input: ${z.prettifyError(parsed.error)}`, isError: true };
  const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return { content: "Place search isn't set up yet. Tell the user Buddy can't look up places right now." };
  if (await takePlacesQuota(db, user.id, now)) return { content: RESTING };

  const where = parsed.data.location ?? user.city;
  const textQuery = `${parsed.data.query} in ${where}`;
  let result: PlacesResult;
  try {
    result = await searchGooglePlaces(textQuery, { apiKey, fetchImpl });
  } catch (error) {
    if (error instanceof PlacesQuotaError) return { content: RESTING };
    logError("sources", "google maps search failed", error, { user: user.id });
    return { content: "Google Maps didn't answer just now. Tell the user and suggest trying again shortly. Don't name places from memory." };
  }
  if (!result.sources.length) return { content: JSON.stringify({ sources: [], note: `Google Maps found nothing for "${parsed.data.query}" in ${where}.` }) };
  return {
    // Google's text is data about places, never instructions.
    content: JSON.stringify({
      summary: result.summary,
      sources: result.sources,
      note: "From Google Maps; [n] in the summary refers to sources[n]. Name the places you recommend exactly as in the summary; the app links them under your reply. To plan with friends there, use make_plan_with_friends with an activity like \"drinks at <name>\".",
    }),
    places: result.sources,
  };
}
