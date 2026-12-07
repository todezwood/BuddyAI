import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";

// Google Maps places in the chat, without any server-only code: shared by the engine, the stored
// history and the page. Google's terms (Maps Experience agent tools, see find_places in
// google.ts) let a reply grounded in Google Maps content stay in the user's chat history, with
// its Google Maps sources right after it. Nothing else from Google is kept: before a round is
// stored, each find_places result is cut down to the sources (place id, title, link).

export const PLACES_TOOL = "find_places";
// The most sources shown under one reply.
export const MAX_PLACE_SOURCES = 6;

// One Google Maps source, as Google returned it: title like "Wildhawk - Google Maps".
export type PlaceSource = { id: string; title: string; url: string };

// "Wildhawk - Google Maps" → "Wildhawk".
export function placeName(title: string) {
  return title.replace(/\s*-\s*Google Maps\s*$/i, "").trim();
}

// Google Maps directions to a place, by its place id (Google's documented Maps URL format).
export function directionsUrl(source: PlaceSource) {
  const params = new URLSearchParams({ api: "1", destination: placeName(source.title), destination_place_id: source.id });
  return `https://www.google.com/maps/dir/?${params}`;
}

function simplify(text: string) {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

// One record per place, the first one seen (callers put this round's results first).
function unique(sources: PlaceSource[]) {
  const byId = new Map<string, PlaceSource>();
  for (const s of sources) if (!byId.has(s.id)) byId.set(s.id, s);
  return [...byId.values()];
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Whole words only: "The Mill" is named in "dinner at the Mill", not in "Camille".
function names(text: string, name: string) {
  return name.length > 1 && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, "u").test(text);
}

// The sources to show under a reply: the places it names, from this round's searches or any
// earlier one in the chat (a follow-up can recommend a place found before). If it names none
// but this round found places, all of those (up to the cap), so a reply that used Google's facts
// in other words still carries its sources.
export function sourcesForReply(found: PlaceSource[], reply: string, earlier: PlaceSource[] = []): PlaceSource[] {
  if (!reply.trim()) return [];
  const text = simplify(reply);
  const named = unique([...found, ...earlier]).filter((s) => names(text, simplify(placeName(s.title))));
  return (named.length ? named : unique(found)).slice(0, MAX_PLACE_SOURCES);
}

function isSource(value: unknown): value is PlaceSource {
  const v = value as PlaceSource;
  return typeof v?.id === "string" && typeof v.title === "string" && typeof v.url === "string" && /^https:\/\//.test(v.url);
}

function resultText(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part?.type === "text" ? String(part.text) : "")).join("");
}

// The sources in a find_places result, full or stored. Anything else gives none.
export function sourcesInResult(content: unknown): PlaceSource[] {
  try {
    const sources = (JSON.parse(resultText(content)) as { sources?: unknown }).sources;
    return Array.isArray(sources) ? sources.filter(isSource) : [];
  } catch {
    return [];
  }
}

function placeCallIds(turns: BetaMessageParam[]) {
  const ids = new Set<string>();
  for (const turn of turns) {
    if (turn.role !== "assistant" || typeof turn.content === "string") continue;
    for (const block of turn.content) if (block.type === "tool_use" && block.name === PLACES_TOOL) ids.add(block.id);
  }
  return ids;
}

// The turns as they may be stored: every find_places result becomes just its sources. Google's
// summary (ratings, hours, addresses) and coordinates never reach the database.
export function storablePlaceTurns(turns: BetaMessageParam[]): BetaMessageParam[] {
  const calls = placeCallIds(turns);
  if (!calls.size) return turns;
  return turns.map((turn) => {
    if (turn.role !== "user" || typeof turn.content === "string") return turn;
    if (!turn.content.some((b) => b.type === "tool_result" && calls.has(b.tool_use_id))) return turn;
    return {
      ...turn,
      content: turn.content.map((block) => {
        if (block.type !== "tool_result" || !calls.has(block.tool_use_id)) return block;
        const sources = sourcesInResult(block.content);
        return { ...block, content: JSON.stringify({ sources, note: "Google Maps details aren't kept. Search again for current details." }) };
      }),
    };
  });
}

// For each find_places call in the turns, the sources its result gave.
export function sourcesByCall(turns: BetaMessageParam[]) {
  const calls = placeCallIds(turns);
  const out = new Map<string, PlaceSource[]>();
  for (const turn of turns) {
    if (turn.role !== "user" || typeof turn.content === "string") continue;
    for (const block of turn.content) {
      if (block.type === "tool_result" && !block.is_error && calls.has(block.tool_use_id)) out.set(block.tool_use_id, sourcesInResult(block.content));
    }
  }
  return out;
}
