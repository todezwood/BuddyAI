import type { PlanSlot } from "@/lib/db/schema";
import { addDaysKey, overlaps, TIME_ZONE, zonedTime } from "./slots";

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

// What a provider read. timeZone is the calendar's own zone, which is what all-day dates
// mean (a "Dec 12" vacation on a New York calendar starts at midnight New York time).
export type CalendarData = { busy: BusyBlock[]; events: CalendarEvent[]; timeZone?: string | null };

// null means the calendar couldn't be read (not connected, revoked, or an error).
export interface CalendarProvider {
  read(userId: string, timeMin: Date, timeMax: Date): Promise<CalendarData | null>;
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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// An all-day event as an instant range in the calendar's time zone (Google's end date is
// exclusive), plus how many days it spans.
function allDayRange(event: CalendarEvent, calendarZone: string) {
  const first = event.start.date!;
  const end = event.end?.date && DATE_ONLY.test(event.end.date) ? event.end.date : addDaysKey(first, 1);
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / DAY_MS);
  return { start: zonedTime(first, 0, 0, calendarZone), end: zonedTime(end, 0, 0, calendarZone), days };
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
export function judgeAvailability(slots: PlanSlot[], data: CalendarData | null, timeZone = TIME_ZONE): Availability {
  if (!data) return { slots: slots.map((s) => ({ ...s, verdict: "unknown" })), notes: [], connected: false };
  const events = data.events.filter((e) => e.status !== "cancelled");
  const calendarZone = data.timeZone || timeZone;
  const notes = new Set<string>();

  const judged = slots.map((slot) => {
    const range = { start: new Date(slot.start), end: new Date(slot.end) };
    const padded = { start: new Date(range.start.getTime() - BUFFER_MS), end: new Date(range.end.getTime() + BUFFER_MS) };
    let verdict: SlotVerdict = "free";

    for (const event of events) {
      const title = event.summary?.trim() ?? "";
      if (event.start.date) {
        // The whole slot against the whole all-day range: a slot ending exactly when a trip
        // starts is still fine.
        const allDay = allDayRange(event, calendarZone);
        if (!overlaps(allDay, range)) continue;
        if (event.eventType === "outOfOffice" || allDay.days > 1 || AWAY_WORDS.test(title)) verdict = "away";
        else if (title) notes.add(`All day on ${event.start.date}: ${title}`);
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
