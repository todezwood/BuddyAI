import type { PlanSlot } from "@/lib/db/schema";
import { addDaysKey, localDayKey, overlaps, TIME_ZONE } from "./slots";

// Calendar fit for one person's own agent. The details read here (titles, all-day blocks,
// out-of-office) stay with that person's agent: only the per-slot verdict leaves, and even
// that only as a preference enum inside a bid.

export type BusyBlock = { start: string; end: string };

// The fields of a Google Calendar event this needs.
export type CalendarEvent = {
  summary?: string;
  status?: string;
  // "transparent" = shows as free; most all-day "Vacation" blocks are, so free/busy misses them.
  transparency?: "opaque" | "transparent";
  eventType?: string;
  start: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

// null means the person hasn't connected Google Calendar.
export interface CalendarProvider {
  read(userId: string, timeMin: Date, timeMax: Date): Promise<{ busy: BusyBlock[]; events: CalendarEvent[] } | null>;
}

export type SlotVerdict = "free" | "busy" | "away" | "unknown";
export type Availability = {
  slots: (PlanSlot & { verdict: SlotVerdict })[];
  // Private: all-day items on those days the agent should weigh itself ("Mom's birthday").
  notes: string[];
  connected: boolean;
};

const BUFFER_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const AWAY_WORDS =
  /\b(vacation|vacay|holiday|holidays|trip|travel|traveling|travelling|flight|flying|pto|ooo|out of office|away|off-?site|conference|retreat|honeymoon|camping|getaway)\b/i;

// The local days an all-day event covers (Google's end date is exclusive).
function allDayKeys(event: CalendarEvent): string[] {
  const first = event.start.date!;
  const end = event.end?.date ?? addDaysKey(first, 1);
  const days: string[] = [];
  for (let d = first; d < end && days.length < 60; d = addDaysKey(d, 1)) days.push(d);
  return days;
}

function timedRange(event: CalendarEvent) {
  const start = new Date(event.start.dateTime!);
  const end = event.end?.dateTime ? new Date(event.end.dateTime) : start;
  return { start, end };
}

// Verdict for each slot from busy blocks plus event details:
//   busy    a busy block overlaps the slot, with 30 minutes either side for getting there
//   away    out of office, a multi-day all-day block, a long timed block (a trip entered with
//           times), or an all-day or "free" event whose title says travel or vacation
//   free    otherwise; other all-day items on that day are returned as private notes
export function judgeAvailability(
  slots: PlanSlot[],
  data: { busy: BusyBlock[]; events: CalendarEvent[] } | null,
  timeZone = TIME_ZONE,
): Availability {
  if (!data) return { slots: slots.map((s) => ({ ...s, verdict: "unknown" })), notes: [], connected: false };
  const events = data.events.filter((e) => e.status !== "cancelled");
  const notes = new Set<string>();

  const judged = slots.map((slot) => {
    const range = { start: new Date(slot.start), end: new Date(slot.end) };
    const padded = { start: new Date(range.start.getTime() - BUFFER_MS), end: new Date(range.end.getTime() + BUFFER_MS) };
    const day = localDayKey(range.start, timeZone);
    let verdict: SlotVerdict = "free";

    for (const event of events) {
      const title = event.summary?.trim() ?? "";
      if (event.start.date) {
        const days = allDayKeys(event);
        if (!days.includes(day)) continue;
        if (event.eventType === "outOfOffice" || days.length > 1 || AWAY_WORDS.test(title)) verdict = "away";
        else if (title) notes.add(`All day on ${day}: ${title}`);
      } else if (event.start.dateTime) {
        const timed = timedRange(event);
        if (!overlaps(timed, padded)) continue;
        if (event.eventType === "outOfOffice") verdict = "away";
        else if (timed.end.getTime() - timed.start.getTime() >= DAY_MS) verdict = "away";
        else if (event.transparency === "transparent" && AWAY_WORDS.test(title)) verdict = "away";
      }
      if (verdict === "away") break;
    }

    if (verdict === "free") {
      const busy = data.busy.some((b) => overlaps({ start: new Date(b.start), end: new Date(b.end) }, padded));
      if (busy) verdict = "busy";
    }
    return { ...slot, verdict };
  });

  return { slots: judged, notes: [...notes], connected: true };
}

export async function checkAvailability(
  provider: CalendarProvider,
  userId: string,
  slots: PlanSlot[],
  timeZone = TIME_ZONE,
): Promise<Availability> {
  if (!slots.length) return { slots: [], notes: [], connected: true };
  const starts = slots.map((s) => new Date(s.start).getTime());
  const ends = slots.map((s) => new Date(s.end).getTime());
  // Read whole days either side so all-day and multi-day blocks are seen.
  const timeMin = new Date(Math.min(...starts) - DAY_MS);
  const timeMax = new Date(Math.max(...ends) + DAY_MS);
  return judgeAvailability(slots, await provider.read(userId, timeMin, timeMax), timeZone);
}
