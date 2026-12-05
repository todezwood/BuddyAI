import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { GoogleReconnectNeeded, listCalendarEvents } from "@/lib/google";
import { logError } from "@/lib/log";
import { SOURCE_NAMES } from "@/lib/events/types";
import { findShowsForUser } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { DEFAULT_TZ, monthGrid, utcWindow } from "./dates";
import { mergeCalendar, toItemsFromGoogle, toItemsFromPlans, toItemsFromShows, type CalendarItem } from "./merge";
import { getScheduledPlans } from "./plans";

export type CalendarWarning = "google_not_connected" | "google_reconnect" | "google_error" | "shows_error";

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

  const [google, plans, shows] = await Promise.allSettled([
    refreshToken ? listCalendarEvents(refreshToken, timeMin, timeMax) : Promise.resolve(null),
    getScheduledPlans(db, userId, timeMin, timeMax),
    suggestions && spotify ? findShowsForUser(db, userId, city) : Promise.resolve(null),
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
  if (plans.status === "rejected") logError("calendar", "plans query failed", plans.reason, { user: userId });
  if (shows.status === "rejected") {
    warnings.push("shows_error");
    logError("calendar", "shows failed", shows.reason, { user: userId });
  }

  const items = mergeCalendar({
    google: google.status === "fulfilled" && google.value ? toItemsFromGoogle(google.value, timeZone) : [],
    plans: plans.status === "fulfilled" ? toItemsFromPlans(plans.value, timeZone) : [],
    suggested:
      shows.status === "fulfilled" && shows.value
        ? toItemsFromShows(shows.value.matches, timeZone, SOURCE_NAMES)
        : [],
  }).filter((item) => item.dayKey >= firstDay && item.dayKey <= lastDay);

  return { weeks, items, warnings, spotifyConnected: Boolean(spotify) };
}
