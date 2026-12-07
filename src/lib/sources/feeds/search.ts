import { formatDay, formatWhen } from "@/app/_components/format";
import type { NormalizedEvent } from "@/lib/events/types";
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
  };
}

export function searchWords(query: string) {
  return query
    .toLowerCase()
    .split(/[^a-z0-9'+&-]+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w.length > 1 && !FILLER.has(w));
}

// Matches on the word or its plural/singular ("movies" finds "movie").
function matches(text: string, word: string) {
  if (text.includes(word)) return true;
  if (word.endsWith("s") && word.length > 3) return text.includes(word.slice(0, -1));
  return false;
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

export function rankEvents(events: (NormalizedEvent & { lineup?: string[] })[], query: string): ListingSummary[] {
  const words = searchWords(query);
  const soonest = [...events].sort((a, b) => a.startAt.localeCompare(b.startAt));
  if (!words.length) return onePerTitle(soonest.map((e) => ({ e }))).map(({ e }) => summarizeFeedEvent(e));
  const ranked = soonest
    .map((e) => {
      const text = [e.title, e.venue ?? "", ...e.tags, ...(e.lineup ?? [])].join(" ").toLowerCase();
      const score = words.filter((w) => (w === "free" ? e.priceCents === 0 : matches(text, w))).length;
      return { e, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.e.startAt.localeCompare(b.e.startAt));
  return onePerTitle(ranked).map(({ e }) => summarizeFeedEvent(e));
}
