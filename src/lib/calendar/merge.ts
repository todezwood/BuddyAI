import type { GoogleCalendarEvent } from "@/lib/google";
import { JAMBASE_CREDIT } from "@/lib/events/links";
import type { ArtistEventMatch } from "@/lib/music/match";
import { addDays, daysBetween, localDayKey } from "./dates";

// One entry on the Calendar tab. Multi-day events appear once per day they cover.
//   google:    the user's own Google Calendar (Luma RSVPs land here through Luma's invite)
//   plan:      a plan the user's Buddy agreed with a friend's Buddy
//   suggested: a show by an artist the user listens to; not a commitment
export type CalendarItem = {
  id: string;
  kind: "google" | "plan" | "suggested";
  title: string;
  dayKey: string;
  allDay: boolean;
  // ISO instants for timed items; null for all-day items.
  start: string | null;
  end: string | null;
  timeZone: string;
  location: string | null;
  url: string | null;
  // Where it came from, when that's worth a label: "Luma", "Resident Advisor", ...
  badge: string | null;
  detail: string | null;
  soldOut: boolean;
  // A plan for an event from JamBase, whose terms ask for a credit on the page.
  jambase?: true;
};

// A scheduled plan, as read from invitations + negotiations + events.
export type PlanRow = {
  invitationId: string;
  title: string;
  url: string;
  venue: string | null;
  start: Date;
  end: Date | null;
  friendName: string | null;
  // The Google event the plan was written to, so it isn't listed twice.
  calendarEventId: string | null;
};

type Internal = CalendarItem & { ref: string; text: string };

// What suggestion matching needs from an event: its day, title and searchable text.
export type Evidence = Pick<Internal, "dayKey" | "title" | "text">;

function googleTitle(e: GoogleCalendarEvent) {
  return e.summary?.trim() || "(No title)";
}

function googleText(e: GoogleCalendarEvent) {
  return [e.summary, e.location, e.description].filter(Boolean).join("\n").toLowerCase();
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LUMA_LINK = /https?:\/\/(?:lu\.ma|(?:www\.)?luma\.com)\/[^\s"'<>)\]]+/i;

export function findLumaLink(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    const match = text?.match(LUMA_LINK);
    if (match) return match[0];
  }
  return null;
}

// A plan Buddy wrote to Google Calendar for a JamBase event (agents/coordinator.ts, finalize): its
// ticket link. Only events with the id Buddy gives its plans count, and only an https link.
export function findJamBasePlanLink(e: GoogleCalendarEvent): string | null {
  if (!/^bp[0-9a-f]{32}$/.test(e.id) || !e.description?.includes(JAMBASE_CREDIT)) return null;
  return e.description.match(/^Tickets \/ RSVP: (https:\/\/[^\s"'<>]+)$/m)?.[1] ?? null;
}

function emptyItem(): Pick<CalendarItem, "location" | "url" | "badge" | "detail" | "soldOut"> {
  return { location: null, url: null, badge: null, detail: null, soldOut: false };
}

// The days shown, so a months-long event costs one item per visible day, not per day it lasts.
export type DayRange = { first: string; last: string };

function clippedDays(from: string, to: string, range?: DayRange): string[] {
  const first = range && range.first > from ? range.first : from;
  const last = range && range.last < to ? range.last : to;
  return first <= last ? daysBetween(first, last) : [];
}

// Timed events lasting a day or more (a weekend trip) show on every day they cover. Shorter
// ones that cross midnight (a 10pm–2am party) show only on the day they start.
function timedDays(start: string, end: string | null, timeZone: string, range?: DayRange): string[] {
  const first = localDayKey(start, timeZone);
  const startMs = new Date(start).getTime();
  const endMs = end ? new Date(end).getTime() : startMs;
  const last = endMs - startMs < DAY_MS ? first : localDayKey(new Date(endMs - 1), timeZone);
  return clippedDays(first, last, range);
}

function spread(base: Omit<Internal, "id" | "dayKey">, idBase: string, days: string[]): Internal[] {
  return days.map((dayKey) => ({ ...base, id: days.length > 1 ? `${idBase}:${dayKey}` : idBase, dayKey }));
}

export function toItemsFromGoogle(events: GoogleCalendarEvent[], timeZone: string, range?: DayRange): Internal[] {
  return events.flatMap((e) => {
    const luma = findLumaLink(e.location, e.description);
    const jambase = findJamBasePlanLink(e);
    const base = {
      ...emptyItem(),
      kind: "google" as const,
      ref: e.id,
      title: googleTitle(e),
      timeZone,
      location: e.location && e.location !== luma ? e.location : null,
      url: luma ?? jambase ?? e.htmlLink ?? null,
      badge: luma ? "Luma" : null,
      ...(jambase ? { jambase: true as const } : {}),
      text: googleText(e),
    };
    const id = `google:${e.id}`;

    if (e.start.date) {
      // All-day: Google's end date is exclusive. Use the literal dates; turning them into
      // instants would move them a day in time zones west of UTC.
      const endExclusive = e.end?.date && e.end.date > e.start.date ? e.end.date : addDays(e.start.date, 1);
      const days = clippedDays(e.start.date, addDays(endExclusive, -1), range);
      return spread({ ...base, allDay: true, start: null, end: null }, id, days);
    }
    if (!e.start.dateTime) return [];
    // Google writes offsets ("…-08:00"); store UTC so items sort as plain strings.
    const start = new Date(e.start.dateTime).toISOString();
    const end = e.end?.dateTime ? new Date(e.end.dateTime).toISOString() : null;
    return spread({ ...base, allDay: false, start, end }, id, timedDays(start, end, timeZone, range));
  });
}

// Every fetched Google event as matching evidence, one entry each (no per-day expansion), so
// events outside the visible grid still stop a show from being suggested again.
export function toEvidenceFromGoogle(events: GoogleCalendarEvent[], timeZone: string): Evidence[] {
  return events.flatMap((e) => {
    const dayKey = e.start.date ?? (e.start.dateTime ? localDayKey(e.start.dateTime, timeZone) : null);
    return dayKey ? [{ dayKey, title: googleTitle(e), text: googleText(e) }] : [];
  });
}

export function toItemsFromPlans(plans: PlanRow[], timeZone: string, range?: DayRange): Internal[] {
  return plans.flatMap((p) => {
    const start = p.start.toISOString();
    const end = p.end?.toISOString() ?? null;
    return spread(
      {
        ...emptyItem(),
        kind: "plan",
        ref: p.calendarEventId ?? p.invitationId,
        title: p.title,
        allDay: false,
        start,
        end,
        timeZone,
        location: p.venue,
        url: p.url,
        badge: "Buddy plan",
        detail: p.friendName ? `With ${p.friendName}` : null,
        text: p.title.toLowerCase(),
      },
      `plan:${p.invitationId}`,
      timedDays(start, end, timeZone, range),
    );
  });
}

export function toItemsFromShows(
  matches: ArtistEventMatch[],
  timeZone: string,
  sourceNames: Record<string, string> = {},
): Internal[] {
  return matches.map(({ event, matchedArtists }) => ({
    ...emptyItem(),
    id: `suggested:${event.externalId}`,
    kind: "suggested",
    ref: event.externalId,
    title: event.title,
    dayKey: localDayKey(event.startAt, timeZone),
    allDay: false,
    start: new Date(event.startAt).toISOString(),
    end: event.endAt ? new Date(event.endAt).toISOString() : null,
    timeZone,
    location: event.venue,
    url: event.url,
    badge: sourceNames[event.source] ?? event.source,
    detail: matchedArtists.length ? `You listen to ${matchedArtists.map((a) => a.name).join(", ")}` : null,
    soldOut: event.soldOut,
    text: event.title.toLowerCase(),
  }));
}

const KIND_ORDER = { plan: 0, google: 1, suggested: 2 } as const;

// Combine the three sources, drop duplicates, and sort for display.
//  - A plan Buddy wrote to Google Calendar shows once, as the plan.
//  - A suggested show the user already has on Google Calendar (its link is in the event,
//    or the titles match on the same day) isn't suggested again.
export function mergeCalendar({
  google = [],
  plans = [],
  suggested = [],
  evidence: extraEvidence = [],
}: {
  google?: Internal[];
  plans?: Internal[];
  suggested?: Internal[];
  // More events to match suggestions against without displaying them.
  evidence?: Evidence[];
}): CalendarItem[] {
  const planRefs = new Set(plans.map((p) => p.ref));
  const keptGoogle = google.filter((g) => !planRefs.has(g.ref));
  const committed = [...plans, ...keptGoogle];
  // Match suggestions against every Google event, including ones folded into a plan: the
  // Google copy may hold the ticket link the plan row lacks.
  const evidence: Evidence[] = [...plans, ...google, ...extraEvidence];

  const keptSuggested = suggested.filter((s) => {
    // The whole link: …/events/1 must not match …/events/10.
    const link = s.url ? new RegExp(`${escapeRegExp(s.url.toLowerCase())}(?![\\w-])`) : null;
    return !evidence.some(
      (c) => (link && link.test(c.text)) || (c.dayKey === s.dayKey && c.title.toLowerCase() === s.text),
    );
  });

  return [...committed, ...keptSuggested]
    .sort(
      (a, b) =>
        a.dayKey.localeCompare(b.dayKey) ||
        Number(b.allDay) - Number(a.allDay) ||
        (a.start ?? "").localeCompare(b.start ?? "") ||
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        a.title.localeCompare(b.title),
    )
    .map(publicItem);
}

// Drop the matching-only fields; `text` can hold a Google event's description.
function publicItem(item: Internal): CalendarItem {
  const { id, kind, title, dayKey, allDay, start, end, timeZone, location, url, badge, detail, soldOut, jambase } = item;
  return { id, kind, title, dayKey, allDay, start, end, timeZone, location, url, badge, detail, soldOut, ...(jambase ? { jambase } : {}) };
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function groupByDay(items: CalendarItem[]): Map<string, CalendarItem[]> {
  const days = new Map<string, CalendarItem[]>();
  for (const item of items) days.set(item.dayKey, [...(days.get(item.dayKey) ?? []), item]);
  return days;
}
