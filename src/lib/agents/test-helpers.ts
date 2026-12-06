// Test-only fakes for running the whole agent network in memory. Not imported by app code.
import { createTestDb, schema, type Db } from "@/lib/db";
import type { FriendCard, FullProfile } from "@/lib/profile/schemas";
import { approveCard, saveDraftCard, saveFullProfile } from "@/lib/profile/store";
import type { CalendarEvent, CalendarProvider } from "./calendar";
import type { Decider, NoticeInput, ScreenInput } from "./decide";
import type { AgentDeps } from "./deps";
import { drain } from "./runner";
import type { FriendPick, Screen } from "./schemas";
import { zonedTime } from "./slots";

export function profile(overrides: Partial<FullProfile> = {}): FullProfile {
  return {
    basics: {
      city: "San Francisco, CA",
      neighborhood: null,
      budgetPerEventUsd: null,
      maxTravelMinutes: null,
      preferredGroupSize: null,
      weeknights: true,
      weekends: true,
      availabilityNotes: null,
    },
    interests: [],
    travelWishlist: [],
    dietary: [],
    dislikes: [],
    hardNos: [],
    keepPrivate: [],
    notes: null,
    ...overrides,
  };
}

export function card(overrides: Partial<FriendCard> = {}): FriendCard {
  return {
    summary: "Into food and music.",
    interests: [{ category: "food", tag: "ramen", level: "high" }],
    notInto: [],
    openTo: { weeknights: true, weekends: true, outOfTownTrips: false },
    ...overrides,
  };
}

// Alex, Jordan and Sam: onboarded, cards approved, and Alex is friends with both.
export async function network(opts: { profiles?: Record<string, FullProfile>; cards?: Record<string, FriendCard> } = {}) {
  const db = await createTestDb();
  const [alex, jordan, sam] = await db
    .insert(schema.users)
    .values([
      { email: "alex@example.com", name: "Alex Rivera" },
      { email: "jordan@example.com", name: "Jordan Lee" },
      { email: "sam@example.com", name: "Sam Park" },
    ])
    .returning();
  const ids = { alex: alex.id, jordan: jordan.id, sam: sam.id };
  for (const [key, id] of Object.entries(ids)) {
    await saveFullProfile(db, id, opts.profiles?.[key] ?? profile());
    const c = opts.cards?.[key] ?? card();
    await saveDraftCard(db, id, c);
    await approveCard(db, id, c);
  }
  for (const friend of [ids.jordan, ids.sam]) {
    const [a, b] = ids.alex < friend ? [ids.alex, friend] : [friend, ids.alex];
    await db.insert(schema.connections).values({ userA: a, userB: b, status: "accepted", requestedBy: ids.alex });
  }
  return { db, ...ids };
}

export function fakeDecider(opts: { screen?: (input: ScreenInput) => Screen } = {}) {
  const calls = {
    pick: [] as Parameters<Decider["pickFriends"]>[0][],
    why: [] as Parameters<Decider["writeWhy"]>[0][],
    screen: [] as ScreenInput[],
    notice: [] as NoticeInput[],
  };
  const decider: Decider = {
    async pickFriends(input): Promise<FriendPick> {
      calls.pick.push(input);
      return { invite: input.friends.map((f) => ({ friendId: f.id })) };
    },
    async writeWhy(input) {
      calls.why.push(input);
      // Echoes the friend's whole card, so a leak of anyone else's card would show up here.
      return `WHY_NOTE ${input.friend.name} likes ${input.friend.card.interests[0]?.tag} ${input.friend.card.summary}`;
    },
    async screen(input) {
      calls.screen.push(input);
      return opts.screen?.(input) ?? { interested: true, declineReason: null, slots: input.slots.map((s) => ({ slotId: s.slotId, pref: "ok" as const })) };
    },
    async writeNotice(input) {
      calls.notice.push(input);
      // Deliberately echoes the person's own private notes: fine for their own chat, and the
      // privacy tests check it never reaches anyone else's.
      return `[${input.kind}] ${input.userName}: ${input.plan.title} ${input.when ?? ""} with ${input.others.join(", ")} ${input.profile?.notes ?? ""}`;
    },
    async pickScoutEvent(input) {
      return input.events[0]?.id ?? null;
    },
  };
  return { decider, calls };
}

export type FakeCalendars = Record<string, { busy?: { start: string; end: string }[]; events?: CalendarEvent[]; timeZone?: string } | null>;

export function fakeCalendar(cals: FakeCalendars): CalendarProvider {
  return {
    async read(userId) {
      const c = cals[userId];
      if (c === null) return null;
      return { busy: c?.busy ?? [], events: c?.events ?? [], timeZone: c?.timeZone ?? null };
    },
  };
}

// A two-hour busy block at `hour` local time on `day`.
export function busyAt(day: string, hour = 19) {
  const start = zonedTime(day, hour);
  return { start: start.toISOString(), end: new Date(start.getTime() + 2 * 3600_000).toISOString() };
}

export function makeDeps(opts: { decider: Decider; calendars?: FakeCalendars; now: Date }) {
  const clock = { now: opts.now };
  // Every write, in order; `events` is what the calendar holds: one event per id, like Google.
  const written: Parameters<AgentDeps["writeCalendarEvent"]>[] = [];
  const events = new Map<string, Parameters<AgentDeps["writeCalendarEvent"]>[1]>();
  const deps: AgentDeps = {
    decider: opts.decider,
    calendar: fakeCalendar(opts.calendars ?? {}),
    now: () => clock.now,
    findScoutEvents: async () => [],
    async writeCalendarEvent(...args) {
      written.push(args);
      events.set(args[1].id, args[1]);
      return { id: args[1].id };
    },
  };
  return { deps, clock, written, events };
}

// Runs queued agent steps until nothing is ready.
export async function settle(db: Db, deps: AgentDeps) {
  for (let i = 0; i < 20; i++) if (!(await drain(db, deps, { limit: 50, deadlineMs: 60_000 }))) return;
}
