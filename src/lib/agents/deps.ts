import type { CalendarProvider } from "./calendar";
import type { Decider, ScoutEvent } from "./decide";

// Everything an agent step needs from the outside world, injected so tests run the whole
// network with a fake model, fake calendars and a fixed clock.
export type AgentDeps = {
  decider: Decider;
  calendar: CalendarProvider;
  // Writes the agreed plan to the organizer's Google Calendar and invites the attendees.
  // Null when the organizer hasn't connected Google.
  writeCalendarEvent(
    organizerId: string,
    event: { summary: string; description?: string; location?: string; start: Date; end: Date; attendeeEmails: string[] },
  ): Promise<{ id: string } | null>;
  // Upcoming events from the person's own connected sources (Luma, music), stored in the
  // events table; ids are event externalIds. Used by the daily scout.
  findScoutEvents(userId: string): Promise<ScoutEvent[]>;
  now(): Date;
};
