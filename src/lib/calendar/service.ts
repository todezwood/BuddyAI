import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { GoogleReconnectNeeded, listCalendarEvents } from "@/lib/google";
import { logError } from "@/lib/log";
import { SOURCE_NAMES } from "@/lib/events/types";
import { MUSIC_WINDOW_DAYS } from "@/lib/events/ingest";
import { findShowsForUser } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { DEFAULT_TZ, monthGrid, utcWindow } from "./dates";
import { mergeCalendar, toEvidenceFromGoogle, toItemsFromGoogle, toItemsFromPlans, toItemsFromShows, type CalendarItem } from "./merge";
import { getScheduledPlans } from "./plans";

export type CalendarWarning =
  | "google_not_connected"
  | "google_reconnect"
  | "google_error"
  | "plans_error"
  | "shows_error";

export type CalendarMonth = {
  weeks: string[][];
  items: CalendarItem[];
  warnings: CalendarWarning[];
  spotifyConnected: boolean;
};

// Everything on the user's calendar for the weeks shown in this month's grid. Each source
// fails on its own: a Google outage still shows plans and suggestions, and vice versa.
export async function getCalendarMonth(
  db: Db,
  userId: string,
  { month, city, suggestions, timeZone = DEFAULT_TZ }: { month: string; city: string; suggestions: boolean; timeZone?: string },
): Promise<CalendarMonth> {
  const weeks = monthGrid(month);
  const firstDay = weeks[0][0];
  const lastDay = weeks.at(-1)!.at(-1)!;
  const { timeMin, timeMax } = utcWindow(firstDay, lastDay);

  const [[user], spotify] = await Promise.all([
    db
      .select({ googleRefreshToken: schema.users.googleRefreshToken })
      .from(schema.users)
      .where(eq(schema.users.id, userId)),
    getSpotifyConnection(db, userId),
  ]);
  const refreshToken = user?.googleRefreshToken ?? null;
  // Shows are only known for the next MUSIC_WINDOW_DAYS; months outside that can't have any,
  // so don't start (or wait on) a city-wide show pull for them.
  const now = Date.now();
  const showsVisible = timeMax.getTime() > now && timeMin.getTime() < now + MUSIC_WINDOW_DAYS * 24 * 60 * 60 * 1000;

  const [google, plans, shows] = await Promise.allSettled([
    refreshToken ? listCalendarEvents(refreshToken, timeMin, timeMax) : Promise.resolve(null),
    getScheduledPlans(db, userId, timeMin, timeMax),
    suggestions && spotify && showsVisible ? findShowsForUser(db, userId, city) : Promise.resolve(null),
  ]);

  const warnings: CalendarWarning[] = [];
  if (!refreshToken) warnings.push("google_not_connected");
  if (google.status === "rejected") {
    if (google.reason instanceof GoogleReconnectNeeded) {
      warnings.push("google_reconnect");
      logError("calendar", "google needs reconnect", google.reason, { user: userId });
    } else {
      warnings.push("google_error");
      logError("calendar", "google events failed", google.reason, { user: userId });
    }
  }
  if (plans.status === "rejected") {
    warnings.push("plans_error");
    logError("calendar", "plans query failed", plans.reason, { user: userId });
  }
  if (shows.status === "rejected") {
    warnings.push("shows_error");
    logError("calendar", "shows failed", shows.reason, { user: userId });
  }

  const range = { first: firstDay, last: lastDay };
  const googleEvents = google.status === "fulfilled" && google.value ? google.value : [];
  const items = mergeCalendar({
    // Display items are clipped to the grid; matching still sees every fetched event.
    google: toItemsFromGoogle(googleEvents, timeZone, range),
    evidence: toEvidenceFromGoogle(googleEvents, timeZone),
    plans: plans.status === "fulfilled" ? toItemsFromPlans(plans.value, timeZone, range) : [],
    suggested:
      shows.status === "fulfilled" && shows.value
        ? toItemsFromShows(shows.value.matches, timeZone, SOURCE_NAMES)
        : [],
  }).filter((item) => item.dayKey >= firstDay && item.dayKey <= lastDay);

  return { weeks, items, warnings, spotifyConnected: Boolean(spotify) };
}
