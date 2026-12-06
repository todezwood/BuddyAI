import "server-only";
import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { createOAuthClient } from "@/lib/google";
import { logError } from "@/lib/log";
import type { BusyBlock, CalendarEvent, CalendarProvider } from "./calendar";

// Reads one person's own primary calendar for their own agent: free/busy plus the event
// fields needed to spot trips and out-of-office (summary, transparency, eventType). Uses the
// calendar.events scope the user already granted at sign-in. Nothing read here is stored.
export function googleCalendarProvider(db: Db): CalendarProvider {
  return {
    async read(userId, timeMin, timeMax) {
      const [user] = await db
        .select({ refreshToken: schema.users.googleRefreshToken })
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      if (!user?.refreshToken) return null;
      try {
        const client = createOAuthClient();
        client.setCredentials({ refresh_token: user.refreshToken });
        const { token } = await client.getAccessToken();
        if (!token) return null;
        const headers = { Authorization: `Bearer ${token}` };

        const freeBusy = fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), items: [{ id: "primary" }] }),
        });
        const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
        url.searchParams.set("timeMin", timeMin.toISOString());
        url.searchParams.set("timeMax", timeMax.toISOString());
        url.searchParams.set("singleEvents", "true");
        url.searchParams.set("maxResults", "250");
        url.searchParams.set("fields", "items(summary,status,transparency,eventType,start,end)");
        const list = fetch(url, { headers });

        const [busyRes, listRes] = await Promise.all([freeBusy, list]);
        if (!busyRes.ok) throw new Error(`freeBusy ${busyRes.status}: ${await busyRes.text()}`);
        if (!listRes.ok) throw new Error(`events.list ${listRes.status}: ${await listRes.text()}`);
        const busy = ((await busyRes.json()) as { calendars: Record<string, { busy: BusyBlock[] }> }).calendars.primary?.busy ?? [];
        const events = ((await listRes.json()) as { items?: CalendarEvent[] }).items ?? [];
        return { busy, events };
      } catch (error) {
        // Treated as "couldn't check" rather than failing the whole plan.
        logError("agents", "calendar read failed", error, { user: userId });
        return null;
      }
    },
  };
}
