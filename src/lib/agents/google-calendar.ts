import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { accessTokenFor } from "@/lib/google";
import { log, logError } from "@/lib/log";
import type { BusyBlock, CalendarData, CalendarEvent, CalendarProvider } from "./calendar";

const MAX_PAGES = 10;
const TIMEOUT_MS = 15_000;
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

export async function googleAccessToken(db: Db, userId: string): Promise<string | null> {
  const [user] = await db
    .select({ refreshToken: schema.users.googleRefreshToken })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  if (!user?.refreshToken) return null;
  // Throws only plain errors (GoogleReconnectNeeded when the grant is revoked), never the
  // client's own error, which holds the refresh token.
  return accessTokenFor(user.refreshToken);
}

// Reads one person's own primary calendar for their own agent: free/busy plus the event
// fields needed to spot trips and out-of-office (summary, transparency, eventType), and the
// calendar's time zone for all-day dates. Uses the calendar.events scope granted at sign-in.
// Nothing read here is stored. Any failure returns null, which the agent treats as unchecked.
export function googleCalendarProvider(db: Db): CalendarProvider {
  return {
    async read(userId, timeMin, timeMax): Promise<CalendarData | null> {
      try {
        const token = await googleAccessToken(db, userId);
        if (!token) return null;
        const headers = { Authorization: `Bearer ${token}` };

        const busyRes = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), items: [{ id: "primary" }] }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!busyRes.ok) throw new Error(`freeBusy ${busyRes.status}: ${await busyRes.text()}`);
        const primary = ((await busyRes.json()) as { calendars: Record<string, { busy?: BusyBlock[]; errors?: unknown[] }> }).calendars.primary;
        // Google can answer 200 with per-calendar errors and no busy list: that's not "free".
        if (!primary || primary.errors?.length) throw new Error(`freeBusy errors: ${JSON.stringify(primary?.errors ?? "no primary")}`);

        const events: CalendarEvent[] = [];
        let timeZone: string | null = null;
        let pageToken: string | undefined;
        for (let page = 0; page < MAX_PAGES; page++) {
          const url = new URL(EVENTS);
          url.searchParams.set("timeMin", timeMin.toISOString());
          url.searchParams.set("timeMax", timeMax.toISOString());
          url.searchParams.set("singleEvents", "true");
          url.searchParams.set("maxResults", "250");
          url.searchParams.set("fields", "timeZone,nextPageToken,items(summary,status,transparency,eventType,start,end)");
          if (pageToken) url.searchParams.set("pageToken", pageToken);
          const listRes = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
          if (!listRes.ok) throw new Error(`events.list ${listRes.status}: ${await listRes.text()}`);
          const data = (await listRes.json()) as { items?: CalendarEvent[]; nextPageToken?: string; timeZone?: string };
          events.push(...(data.items ?? []));
          timeZone ??= data.timeZone ?? null;
          pageToken = data.nextPageToken;
          if (!pageToken) break;
        }
        if (pageToken) throw new Error("events.list: too many pages");
        return { busy: primary.busy ?? [], events, timeZone };
      } catch (error) {
        logError("agents", "calendar read failed", error, { user: userId });
        return null;
      }
    },
  };
}

type EventWrite = { id: string; summary: string; description?: string; location?: string; start: Date; end: Date; attendeeEmails: string[] };

// Writes a plan's event to the organizer's primary calendar under a fixed id, inviting the
// attendees (sendUpdates=all). If that id already exists (a retry, or a late yes), the same
// event's attendees are updated instead, so nobody is invited twice. If the organizer deleted
// it, it stays deleted (and is reported as such). Null when there's no Google connection.
export async function upsertCalendarEvent(db: Db, organizerId: string, event: EventWrite): Promise<{ id: string; deleted?: boolean } | null> {
  const token = await googleAccessToken(db, organizerId);
  if (!token) return null;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const attendees = event.attendeeEmails.map((email) => ({ email }));

  const insert = await fetch(`${EVENTS}?sendUpdates=all`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      id: event.id,
      summary: event.summary,
      description: event.description,
      location: event.location,
      start: { dateTime: event.start.toISOString() },
      end: { dateTime: event.end.toISOString() },
      attendees,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (insert.ok) return { id: ((await insert.json()) as { id: string }).id };
  if (insert.status !== 409) throw new Error(`events.insert ${insert.status}: ${await insert.text()}`);

  // Already there: read it, and add anyone new without dropping guests the organizer added.
  // The update is conditional on the version read (If-Match): if another write changed the
  // attendees in between, Google answers 412. Either way the event is read again afterwards and
  // anyone still missing is added, so overlapping writes for the same plan never drop anyone.
  // Attendees are sent back whole, keeping their replies.
  for (let attempt = 0; attempt < 4; attempt++) {
    const existingRes = await fetch(`${EVENTS}/${event.id}?fields=etag,status,attendees`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!existingRes.ok) throw new Error(`events.get ${existingRes.status}: ${await existingRes.text()}`);
    const existing = (await existingRes.json()) as { etag?: string; status?: string; attendees?: { email: string }[] };
    if (existing.status === "cancelled") {
      log("agents", "calendar event was deleted by the organizer", { event: event.id });
      return { id: event.id, deleted: true };
    }
    const have = new Set((existing.attendees ?? []).map((a) => a.email.toLowerCase()));
    const missing = attendees.filter((a) => !have.has(a.email.toLowerCase()));
    if (!missing.length) return { id: event.id };
    const patch = await fetch(`${EVENTS}/${event.id}?sendUpdates=all`, {
      method: "PATCH",
      headers: existing.etag ? { ...headers, "If-Match": existing.etag } : headers,
      body: JSON.stringify({ attendees: [...(existing.attendees ?? []), ...missing] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!patch.ok && patch.status !== 412) throw new Error(`events.patch ${patch.status}: ${await patch.text()}`);
  }
  throw new Error("events.patch: attendees kept changing");
}
