import { localToUtcIso } from "@/lib/events/time";
import type { NormalizedEvent } from "@/lib/events/types";

export type PullWindow = { from: Date; to: Date };

// What a feed pull produces; lineup is only filled where the Source lists performers.
export type FeedEvent = NormalizedEvent & { lineup?: string[] };

export const DEFAULT_TZ = "America/Los_Angeles";
export const ALL_DAY_TAG = "all day";
// Rows are never deleted (plans point at them), so each pull is capped.
export const MAX_EVENTS_PER_PULL = 300;

const DAY = 24 * 60 * 60 * 1000;

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.includes("/")) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// An all-day listing has no start time; it's stored at 10am local so it sorts with the day's
// events, and tagged so Buddy says "all day" instead of a time.
export function allDayStart(date: string, timeZone: string) {
  return localToUtcIso(`${date.slice(0, 10)}T10:00:00`, timeZone);
}

export function inWindow(iso: string, { from, to }: PullWindow) {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t >= from.getTime() - DAY && t <= to.getTime();
}

// Every date of a repeating listing is kept (so "Friday" finds Friday's showing), but no single
// title may fill a pull: a runaway daily repeat is cut at MAX_PER_TITLE.
const MAX_PER_TITLE = 60;

export function capRepeats<T extends NormalizedEvent>(events: T[], maxPerTitle = MAX_PER_TITLE) {
  const sorted = [...events].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const counts = new Map<string, number>();
  return sorted.filter((e) => {
    const key = e.title.toLowerCase();
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n <= maxPerTitle;
  });
}

// One bad entry from a Source is skipped, never allowed to sink the whole pull.
export function safely<T>(normalize: () => T, fallback: T): T {
  try {
    return normalize();
  } catch {
    return fallback;
  }
}

export function ymd(date: Date) {
  return date.toISOString().slice(0, 10);
}
