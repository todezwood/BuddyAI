import type { PlanSlot, SlotPref } from "@/lib/db/schema";

// Pure time-slot logic for the Coordinator: generating candidates, scoring bids and awarding a
// slot. Everything here is plain code on purpose: models tend to accept whichever option they
// see first, so slot choice must never depend on how candidates were listed.

export const TIME_ZONE = "America/Los_Angeles";
export const MAX_CANDIDATES = 5;
export const MAX_ROUNDS = 3;
const MIN_LEAD_MS = 2 * 60 * 60 * 1000;

export const PREF_WEIGHT: Record<SlotPref, number> = { great: 3, ok: 2, only_if_needed: 1, no: 0 };

function parts(date: Date, timeZone: string) {
  const out = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      weekday: "short",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return out as Record<"year" | "month" | "day" | "hour" | "minute" | "second" | "weekday", string>;
}

// "2026-12-10" for the calendar day this instant falls on in timeZone.
export function localDayKey(date: Date, timeZone = TIME_ZONE) {
  const p = parts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function localWeekday(date: Date, timeZone = TIME_ZONE) {
  return WEEKDAYS.indexOf(parts(date, timeZone).weekday);
}

// The instant that is `hour:minute` local time on dayKey in timeZone (DST-safe).
export function zonedTime(dayKey: string, hour: number, minute = 0, timeZone = TIME_ZONE): Date {
  const [y, m, d] = dayKey.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  // Find the zone's offset at the guess, then correct once more in case the offset changed.
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const p = parts(new Date(ts), timeZone);
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    ts = guess - (asUtc - ts);
  }
  return new Date(ts);
}

export function addDaysKey(dayKey: string, days: number) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function slotKey(slot: PlanSlot) {
  return `${new Date(slot.start).toISOString()}/${new Date(slot.end).toISOString()}`;
}

export function overlaps(a: { start: Date; end: Date }, b: { start: Date; end: Date }) {
  return a.start < b.end && b.start < a.end;
}

// Friday evening counts as weekend; Saturday and Sunday are weekend days.
export function isWeekend(start: Date, timeZone = TIME_ZONE) {
  const day = localWeekday(start, timeZone);
  if (day === 0 || day === 6) return true;
  return day === 5 && Number(parts(start, timeZone).hour) >= 17;
}

// Every possible slot for a flexible plan: one per day in the window at the organizer's start
// hour, at least two hours from now, on the kinds of days they're open to. Sorted by time.
export function generateCandidates(opts: {
  windowStart: Date;
  windowEnd: Date;
  startHour: number;
  durationMinutes: number;
  now: Date;
  weeknights: boolean;
  weekends: boolean;
  timeZone?: string;
}): PlanSlot[] {
  const tz = opts.timeZone ?? TIME_ZONE;
  const slots: PlanSlot[] = [];
  const lastDay = localDayKey(opts.windowEnd, tz);
  // Start at the first day that could hold a slot, so a window reaching into the past doesn't
  // spend the day budget on days already gone.
  const earliest = new Date(Math.max(opts.windowStart.getTime(), opts.now.getTime() + MIN_LEAD_MS));
  for (let day = localDayKey(earliest, tz), i = 0; day <= lastDay && i < 60; day = addDaysKey(day, 1), i++) {
    const start = zonedTime(day, opts.startHour, 0, tz);
    const end = new Date(start.getTime() + opts.durationMinutes * 60_000);
    if (start < opts.windowStart || end > opts.windowEnd) continue;
    // Strictly more than the lead: a slot exactly at it would have no time left to answer.
    if (start.getTime() <= opts.now.getTime() + MIN_LEAD_MS) continue;
    const weekend = isWeekend(start, tz);
    if (weekend ? !opts.weekends : !opts.weeknights) continue;
    slots.push({ start: start.toISOString(), end: end.toISOString() });
  }
  return slots;
}

// The next round's candidates: up to `max` untried slots, spread evenly across what's left so
// one round doesn't spend every candidate on the same few days.
export function nextRound(all: PlanSlot[], tried: PlanSlot[], max = MAX_CANDIDATES): PlanSlot[] {
  const used = new Set(tried.map(slotKey));
  const left = all.filter((s) => !used.has(slotKey(s)));
  if (left.length <= max) return left;
  const picked: PlanSlot[] = [];
  for (let i = 0; i < max; i++) picked.push(left[Math.round((i * (left.length - 1)) / (max - 1))]);
  return [...new Map(picked.map((s) => [slotKey(s), s])).values()];
}

export type Bid = { userId: string; slots: (PlanSlot & { pref: SlotPref })[] };
export type ScoredSlot = { slot: PlanSlot; attendees: string[]; score: number };

// Who can make each candidate, and how much they like it. Bids for other slots are ignored.
export function scoreSlots(candidates: PlanSlot[], bids: Bid[]): ScoredSlot[] {
  return candidates.map((slot) => {
    const key = slotKey(slot);
    const attendees: string[] = [];
    let score = 0;
    for (const bid of bids) {
      const pref = bid.slots.find((s) => slotKey(s) === key)?.pref ?? "no";
      if (pref === "no") continue;
      attendees.push(bid.userId);
      score += PREF_WEIGHT[pref];
    }
    return { slot, attendees: attendees.sort(), score };
  });
}

// The winning slot: most friends, then highest preference, then earliest. Null when no slot
// has at least `minOthers` friends. The organizer is free for every candidate by construction.
export function award(scored: ScoredSlot[], minOthers: number): ScoredSlot | null {
  const viable = scored.filter((s) => s.attendees.length >= minOthers);
  if (!viable.length) return null;
  return [...viable].sort(
    (a, b) =>
      b.attendees.length - a.attendees.length ||
      b.score - a.score ||
      new Date(a.slot.start).getTime() - new Date(b.slot.start).getTime(),
  )[0];
}
