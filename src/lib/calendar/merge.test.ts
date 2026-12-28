import { describe, expect, it } from "vitest";
import type { GoogleCalendarEvent } from "@/lib/google";
import type { ArtistEventMatch } from "@/lib/music/match";
import {
  findLumaLink,
  groupByDay,
  mergeCalendar,
  toEvidenceFromGoogle,
  toItemsFromGoogle,
  toItemsFromPlans,
  toItemsFromShows,
} from "./merge";

const TZ = "America/Los_Angeles";

function g(id: string, e: Partial<GoogleCalendarEvent>): GoogleCalendarEvent {
  return { id, summary: `Event ${id}`, start: { dateTime: "2026-12-19T18:00:00-08:00" }, ...e };
}

function show(id: string, startAt: string, url = `https://ra.co/events/${id}`): ArtistEventMatch {
  return {
    event: {
      source: "resident_advisor",
      externalId: `ra:${id}`,
      title: `Show ${id}`,
      url,
      startAt,
      endAt: null,
      timezone: TZ,
      venue: "The Midway",
      neighborhood: null,
      priceCents: 2500,
      soldOut: false,
      coverUrl: null,
      tags: [],
      lineup: ["Artist"],
    },
    matchedArtists: [{ spotifyId: "a", name: "Artist", imageUrl: null, genres: [], weight: 1, sources: [] }],
    score: 1,
  };
}

describe("toItemsFromGoogle", () => {
  it("keeps all-day events on their literal date in Pacific time", () => {
    const [item] = toItemsFromGoogle([g("a", { start: { date: "2026-12-19" }, end: { date: "2026-12-20" } })], TZ);
    expect(item).toMatchObject({ dayKey: "2026-12-19", allDay: true, start: null });
  });

  it("spreads a multi-day all-day event over each day, end date exclusive", () => {
    const items = toItemsFromGoogle([g("trip", { start: { date: "2026-12-24" }, end: { date: "2026-12-27" } })], TZ);
    expect(items.map((i) => i.dayKey)).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
  });

  it("puts a 9pm event on its local day and stores the start in UTC", () => {
    const [item] = toItemsFromGoogle(
      [g("late", { start: { dateTime: "2026-12-19T21:00:00-08:00" }, end: { dateTime: "2026-12-19T23:00:00-08:00" } })],
      TZ,
    );
    expect(item.dayKey).toBe("2026-12-19");
    expect(item.start).toBe("2026-12-20T05:00:00.000Z");
  });

  it("shows a party that runs past midnight only on the day it starts", () => {
    const items = toItemsFromGoogle(
      [g("party", { start: { dateTime: "2026-12-19T22:00:00-08:00" }, end: { dateTime: "2026-12-20T02:00:00-08:00" } })],
      TZ,
    );
    expect(items.map((i) => i.dayKey)).toEqual(["2026-12-19"]);
  });

  it("spreads a timed event lasting days over each day", () => {
    const items = toItemsFromGoogle(
      [g("conf", { start: { dateTime: "2026-12-18T17:00:00-08:00" }, end: { dateTime: "2026-12-20T15:00:00-08:00" } })],
      TZ,
    );
    expect(items.map((i) => i.dayKey)).toEqual(["2026-12-18", "2026-12-19", "2026-12-20"]);
  });

  it("clips long events to the days shown", () => {
    const range = { first: "2026-11-29", last: "2027-01-02" };
    const allDay = toItemsFromGoogle([g("year", { start: { date: "2026-01-01" }, end: { date: "2028-01-01" } })], TZ, range);
    expect(allDay).toHaveLength(35);
    expect([allDay[0].dayKey, allDay.at(-1)!.dayKey]).toEqual(["2026-11-29", "2027-01-02"]);
    const timed = toItemsFromGoogle(
      [g("outside", { start: { dateTime: "2026-10-01T09:00:00-07:00" }, end: { dateTime: "2026-10-03T09:00:00-07:00" } })],
      TZ,
      range,
    );
    expect(timed).toEqual([]);
  });

  it("links a Buddy plan for a JamBase event to its tickets, and nothing pretending to be one", () => {
    const description = "Tickets / RSVP: https://link.dice.fm/x\nPlanned by your Buddies.\nConcert data by JamBase";
    const id = `bp${"0a".repeat(16)}`;
    const htmlLink = "https://calendar.google.com/x";
    const [plan] = mergeCalendar({ google: toItemsFromGoogle([g(id, { description, htmlLink })], TZ) });
    expect(plan).toMatchObject({ url: "https://link.dice.fm/x", jambase: true });
    for (const e of [g("someone-elses", { description, htmlLink }), g(id, { description: description.replace("https:", "javascript:"), htmlLink })]) {
      const [item] = toItemsFromGoogle([e], TZ);
      expect(item.url).toBe(htmlLink);
      expect(item.jambase).toBeUndefined();
    }
  });

  it("badges Luma RSVPs and links to the Luma page", () => {
    const [item] = toItemsFromGoogle(
      [g("luma", { location: "https://lu.ma/abc123", description: "Get up-to-date information at: https://lu.ma/abc123", htmlLink: "https://calendar.google.com/x" })],
      TZ,
    );
    expect(item).toMatchObject({ badge: "Luma", url: "https://lu.ma/abc123", location: null });
    expect(findLumaLink(null, "see https://luma.com/event/evt-1?x=1 for details")).toBe("https://luma.com/event/evt-1?x=1");
    expect(findLumaLink("123 Main St")).toBeNull();
  });

  it("names untitled events", () => {
    const [item] = toItemsFromGoogle([g("x", { summary: "  " })], TZ);
    expect(item.title).toBe("(No title)");
  });
});

describe("mergeCalendar", () => {
  it("lists a plan Buddy wrote to Google Calendar once, as the plan", () => {
    const items = mergeCalendar({
      google: toItemsFromGoogle([g("gcal-1", { summary: "Concert with Sam" })], TZ),
      plans: toItemsFromPlans(
        [
          {
            invitationId: "inv-1",
            title: "Concert",
            url: "https://ra.co/events/1",
            venue: null,
            start: new Date("2026-12-20T02:00:00Z"),
            end: null,
            friendName: "Sam",
            calendarEventId: "gcal-1",
          },
        ],
        TZ,
      ),
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "plan", detail: "With Sam", dayKey: "2026-12-19" });
  });

  it("drops a suggestion the user already has on Google Calendar", () => {
    const items = mergeCalendar({
      google: toItemsFromGoogle(
        [
          g("has-link", { description: "Tickets: https://ra.co/events/1. Also https://ra.co/events/30" }),
          g("same-title", { summary: "show 2", start: { dateTime: "2026-12-21T20:00:00-08:00" } }),
        ],
        TZ,
      ),
      suggested: toItemsFromShows(
        [
          show("1", "2026-12-25T04:00:00Z"),
          show("2", "2026-12-22T04:00:00Z"),
          show("3", "2026-12-22T04:00:00Z"),
        ],
        TZ,
      ),
    });
    expect(items.filter((i) => i.kind === "suggested").map((i) => i.title)).toEqual(["Show 3"]);
  });

  it("still uses a Google event folded into a plan as evidence against suggesting the show", () => {
    const items = mergeCalendar({
      google: toItemsFromGoogle([g("gcal-9", { summary: "Night out", description: "https://ra.co/events/9" })], TZ),
      plans: toItemsFromPlans(
        [
          {
            invitationId: "inv-9",
            title: "Night out",
            url: "https://buddy.example/plan",
            venue: null,
            start: new Date("2026-12-20T02:00:00Z"),
            end: null,
            friendName: null,
            calendarEventId: "gcal-9",
          },
        ],
        TZ,
      ),
      suggested: toItemsFromShows([show("9", "2026-12-27T04:00:00Z")], TZ),
    });
    expect(items.map((i) => i.kind)).toEqual(["plan"]);
  });

  it("matches suggestions against fetched Google events outside the grid", () => {
    const range = { first: "2026-11-29", last: "2027-01-02" };
    // Nov 28 is fetched (the window is padded a day) but not shown on December's grid.
    const fetched = [g("nov28", { start: { dateTime: "2026-11-28T12:00:00-08:00" }, description: "Bought https://ra.co/events/5" })];
    const items = mergeCalendar({
      google: toItemsFromGoogle(fetched, TZ, range),
      evidence: toEvidenceFromGoogle(fetched, TZ),
      suggested: toItemsFromShows([show("5", "2026-12-12T04:00:00Z")], TZ),
    });
    expect(items).toEqual([]);
  });

  it("sorts by day, all-day first, then time, plans before Google before suggestions", () => {
    const items = mergeCalendar({
      google: toItemsFromGoogle(
        [
          g("evening", { summary: "Dinner", start: { dateTime: "2026-12-19T19:00:00-08:00" } }),
          g("allday", { summary: "Holiday", start: { date: "2026-12-19" }, end: { date: "2026-12-20" } }),
          g("next", { summary: "Brunch", start: { dateTime: "2026-12-20T10:00:00-08:00" } }),
        ],
        TZ,
      ),
      suggested: toItemsFromShows([show("4", "2026-12-20T03:00:00Z")], TZ, { resident_advisor: "Resident Advisor" }),
    });
    expect(items.map((i) => i.title)).toEqual(["Holiday", "Dinner", "Show 4", "Brunch"]);
    expect(items[2]).toMatchObject({ kind: "suggested", badge: "Resident Advisor", detail: "You listen to Artist" });
    expect(items[0]).not.toHaveProperty("text");
    expect([...groupByDay(items).keys()]).toEqual(["2026-12-19", "2026-12-20"]);
  });
});
