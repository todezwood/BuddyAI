import { formatDay, formatWhen } from "@/app/_components/format";
import { ticketSite } from "@/lib/events/links";
import type { NormalizedEvent } from "@/lib/events/types";
import { showKey } from "../same-show";
import type { ListingSummary } from "../types";
import { ALL_DAY_TAG } from "./common";

// Keyword search over saved rows. Words that say nothing about the kind of thing ("what's on
// this weekend") are dropped; if nothing is left, the soonest events answer.

const FILLER = new Set(
  "a an and or the of in on at for to do with near me my us our this that these next weekend weekday tonight today tomorrow week month events event things thing stuff fun something anything cool good happening going whats what's what is are any some ideas plans plan options sf san francisco bay area city around".split(
    " ",
  ),
);

function price(cents: number | null) {
  if (cents === 0) return "free";
  return cents == null ? null : `from $${Math.round(cents / 100)}`;
}

export function summarizeFeedEvent(e: NormalizedEvent & { lineup?: string[] }): ListingSummary {
  const allDay = e.tags.includes(ALL_DAY_TAG);
  return {
    id: e.externalId,
    source: e.source,
    title: e.title,
    when: allDay ? `${formatDay(e.startAt, e.timezone)} (all day)` : formatWhen(e.startAt, e.timezone),
    where: e.venue ?? e.neighborhood,
    price: price(e.priceCents),
    soldOut: e.soldOut || undefined,
    tickets_at: e.source === "jambase" ? (ticketSite(e.url) ?? undefined) : undefined,
    show: showKey(e),
  };
}

export function searchWords(query: string) {
  return query
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .split(/[^a-z0-9-]+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => w.length > 1 && !FILLER.has(w));
}

// Whole words, singular or plural: "movies" finds "movie", but "art" never finds "heart" and
// "run" never finds "first-run".
// Titles and venues split into words; a Source's labels keep their hyphens ("first-run").
function wordSet(text: string[], labels: string[]) {
  const words = text.join(" ").toLowerCase().split(/[^a-z0-9]+/);
  const labelWords = labels.flatMap((l) => l.toLowerCase().split(/\s+/)).map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""));
  return new Set([...words, ...labelWords].filter(Boolean));
}

function matchesWord(words: Set<string>, word: string) {
  return words.has(word) || (word.endsWith("s") && words.has(word.slice(0, -1))) || words.has(`${word}s`);
}

// "first-run" matches the intact label; "spider-man" also matches a title split into "spider" and
// "man". A bare "run" still never matches the label "first-run".
function matches(words: Set<string>, term: string) {
  if (matchesWord(words, term)) return true;
  const parts = term.split("-").filter(Boolean);
  return parts.length > 1 && parts.every((p) => matchesWord(words, p));
}

// Each title once, at its soonest date: a daily exhibition shouldn't fill the results.
function onePerTitle<T extends { e: NormalizedEvent }>(ranked: T[]) {
  const seen = new Set<string>();
  return ranked.filter(({ e }) => {
    const key = e.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// A vague question ("what's on this weekend") gets only the soonest few from each feed Source, so
// a busy calendar can't crowd out Luma and the music Sources.
export const VAGUE_PER_SOURCE = 3;

export function rankEvents(events: (NormalizedEvent & { lineup?: string[] })[], query: string): ListingSummary[] {
  const words = searchWords(query);
  const soonest = [...events].sort((a, b) => a.startAt.localeCompare(b.startAt));
  if (!words.length) return onePerTitle(soonest.map((e) => ({ e }))).slice(0, VAGUE_PER_SOURCE).map(({ e }) => summarizeFeedEvent(e));
  const ranked = soonest
    .map((e) => {
      const text = wordSet([e.title, e.venue ?? "", ...(e.lineup ?? [])], e.tags);
      const score = words.filter((w) => (w === "free" ? e.priceCents === 0 : matches(text, w))).length;
      return { e, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.e.startAt.localeCompare(b.e.startAt));
  return onePerTitle(ranked).map(({ e }) => summarizeFeedEvent(e));
}
