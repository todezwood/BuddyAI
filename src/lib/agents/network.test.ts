import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { findJamBasePlanLink } from "@/lib/calendar/merge";
import { schema, type Db } from "@/lib/db";
import { calendarEventIdFor, respondToPlan, startPlan } from "./coordinator";
import type { AgentDeps } from "./deps";
import { getThread, hideAllNotices, howItStarted, listMyPlans, listNotices, noticesForContext } from "./store";
import { localDayKey, zonedTime } from "./slots";
import { busyAt, card, fakeDecider, makeDeps, network, profile, settle } from "./test-helpers";

// Monday 7 Dec 2026, 10am in San Francisco.
const NOW = new Date("2026-12-07T18:00:00Z");

async function addConcert(db: Db, day = "2026-12-10", hour = 21) {
  const start = zonedTime(day, hour);
  const [event] = await db
    .insert(schema.events)
    .values({
      source: "ticketmaster",
      externalId: "tm:calvin",
      title: "Calvin Harris",
      url: "https://example.com/calvin",
      startAt: start,
      endAt: new Date(start.getTime() + 3 * 3600_000),
      venue: "Bill Graham",
      tags: ["EDM", "concerts"],
    })
    .returning();
  return event;
}

const dayOf = (iso: string | Date) => localDayKey(new Date(iso));

// Answers the proposal the person currently sees, as the plan card does.
async function answer(db: Db, deps: AgentDeps, userId: string, planId: string, decision: "accept" | "decline" | "another_time") {
  const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.id, planId));
  return respondToPlan(db, deps, userId, planId, decision, plan.proposal);
}

describe("agent network: a fixed-time event", () => {
  it("never invites a friend whose card rules it out, then confirms and writes one calendar event", async () => {
    const { db, alex, jordan, sam } = await network({ cards: { sam: card({ notInto: ["concerts"] }) } });
    await addConcert(db);
    const { decider, calls } = fakeDecider();
    const { deps, written } = makeDeps({ decider, now: NOW });

    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" });
    expect(started).toMatchObject({ kind: "started", inviting: null, times: 1 });
    expect(calls.pick[0].friends.map((f) => f.name)).toEqual(["Jordan"]);
    await settle(db, deps);

    // Both humans now have a suggestion; Sam has nothing.
    const alexPlans = await listMyPlans(db, alex);
    expect(alexPlans[0]).toMatchObject({ status: "proposed", others: ["Jordan"], canRespond: true });
    expect(await listMyPlans(db, sam)).toEqual([]);
    expect((await listNotices(db, jordan)).map((n) => n.kind)).toEqual(["suggestion"]);
    expect((await listNotices(db, jordan))[0].plan?.why).toContain("WHY_NOTE");

    const planId = alexPlans[0].id;
    expect(await answer(db, deps, jordan, planId, "accept")).toEqual({ kind: "accepted", confirmed: false });
    expect(await answer(db, deps, alex, planId, "accept")).toEqual({ kind: "accepted", confirmed: true });
    expect(await answer(db, deps, alex, planId, "accept")).toEqual({ kind: "not_pending" });
    await settle(db, deps);
    await settle(db, deps);

    expect(written).toHaveLength(1);
    expect(written[0][0]).toBe(alex);
    expect(written[0][1].attendeeEmails).toEqual(["jordan@example.com"]);
    expect((await listMyPlans(db, jordan))[0].status).toBe("confirmed");
    expect((await listNotices(db, alex)).map((n) => n.text.split("]")[0])).toEqual(["[suggestion", "[confirmed"]);
  });

  it("doesn't start when the organizer is away, and tells them why", async () => {
    const { db, alex } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({
      decider,
      now: NOW,
      calendars: { [alex]: { events: [{ summary: "Ski week", start: { date: "2026-12-09" }, end: { date: "2026-12-12" } }] } },
    });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" })).toEqual({
      kind: "organizer_unavailable",
      reason: "away",
    });
  });
});

describe("agent network: a flexible plan", () => {
  it("skips a vacation marked free, runs a second round, and lands where everyone is free", async () => {
    const { db, alex, jordan, sam } = await network();
    const { decider } = fakeDecider();
    const tahoe = { summary: "Tahoe trip", transparency: "transparent" as const, start: { date: "2026-12-12" }, end: { date: "2026-12-13" } };
    const { deps } = makeDeps({
      decider,
      now: NOW,
      calendars: {
        // Round 1 offers Mon, Wed, Thu, Sat, Sun. Nobody can do any of them.
        [jordan]: { busy: ["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-13", "2026-12-08"].map((d) => busyAt(d)), events: [tahoe] },
        [sam]: { busy: ["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-12", "2026-12-13"].map((d) => busyAt(d)) },
      },
    });

    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["jordan", "Sam Park"] });
    expect(started).toMatchObject({ kind: "started", inviting: ["Jordan", "Sam"], times: 5 });
    await settle(db, deps);

    const [plan] = await db.select().from(schema.plans);
    expect(plan.round).toBe(2);
    expect(plan.status).toBe("proposed");
    // Round 2 offered Tue and Fri; only Friday works for both.
    expect(dayOf(plan.finalStart!)).toBe("2026-12-11");
    const view = (await listMyPlans(db, alex))[0];
    expect(view.others.sort()).toEqual(["Jordan", "Sam"]);

    // Jordan's own agent saw Saturday as away (the trip), even though it was marked free.
    const [jordanBid] = await db.select().from(schema.agentMessages).where(eq(schema.agentMessages.fromUser, jordan));
    const sat = (jordanBid.parts[0].data as { slots: { start: string; pref: string }[] }).slots.find((s) => dayOf(s.start) === "2026-12-12");
    expect(sat?.pref).toBe("no");
  });

  it("treats a friend with the organizer's own name as the friend, and lists real names for a misspelled one", async () => {
    const { db, alex, jordan } = await network();
    // Two different accounts with one name (e.g. someone's second Google account).
    await db.update(schema.users).set({ name: "Alex Rivera" }).where(eq(schema.users.id, jordan));
    const { decider, calls } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });

    // A name too short to tell a typo from someone else isn't guessed: Buddy gets the real names.
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Alx"] })).toEqual({
      kind: "unknown_friends",
      names: ["Alx"],
      known: expect.arrayContaining(["Alex Rivera", "Sam Park"]),
    });

    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Alex Rivera"] });
    expect(started).toMatchObject({ kind: "started", inviting: ["Alex"] });
    const invitees = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"));
    expect(invitees.map((p) => p.userId)).toEqual([jordan]);
    // A named friend is invited in code: no model picks or vetoes them.
    expect(calls.pick).toHaveLength(0);
  });

  it("takes a close spelling or a short form to mean the one friend it fits, and says so", async () => {
    const { db, alex, jordan } = await network();
    await db.update(schema.users).set({ name: "Jarmar Ledesma" }).where(eq(schema.users.id, jordan));
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    const start = (name: string, activity: string) => startPlan(db, deps, { organizerId: alex, origin: "chat", activity, friendNames: [name] });

    expect(await start("Jamar", "Jazz")).toMatchObject({ kind: "started", inviting: ["Jarmar"], matched: [{ asked: "Jamar", name: "Jarmar Ledesma" }] });
    expect(await start("Jarmar", "Drinks")).toMatchObject({ kind: "started", inviting: ["Jarmar"], matched: [] });
    expect(await start("Bob", "Tacos")).toEqual({ kind: "unknown_friends", names: ["Bob"], known: expect.arrayContaining(["Jarmar Ledesma", "Sam Park"]) });
    // Someone else with a similar name is never taken for a friend: a typo keeps the first letter.
    expect(await start("Karmar", "Tacos")).toMatchObject({ kind: "unknown_friends", names: ["Karmar"] });
    expect(await start("Pam", "Tacos")).toMatchObject({ kind: "unknown_friends", names: ["Pam"] });
  });

  it("matches names regardless of case, spacing and accents, and asks when a first name fits two friends", async () => {
    const { db, alex, jordan, sam } = await network();
    await db.update(schema.users).set({ name: "José Núñez" }).where(eq(schema.users.id, jordan));
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });

    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Tacos", friendNames: ["  jose   NUNEZ "] })).toMatchObject({
      kind: "started",
      inviting: ["José"],
    });

    await db.update(schema.users).set({ name: "José Park" }).where(eq(schema.users.id, sam));
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Drinks", friendNames: ["Jose"] })).toEqual({
      kind: "ambiguous_friends",
      names: ["Jose"],
      options: expect.arrayContaining(["José Núñez", "José Park"]),
    });
    // The full name settles it.
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Drinks", friendNames: ["José Park"] })).toMatchObject({
      kind: "started",
      inviting: ["José"],
    });
  });

  it("won't invite a friend to the same event twice on its own, but does when the user insists", async () => {
    const { db, alex, jordan, sam } = await network();
    await addConcert(db);
    const { decider, calls } = fakeDecider({
      // Jordan's agent says no to the concert.
      screen: (input) =>
        input.userName === "Jordan"
          ? { interested: false, declineReason: "not_interested", slots: [] }
          : { interested: true, declineReason: null, slots: input.slots.map((s) => ({ slotId: s.slotId, pref: "ok" as const })) },
    });
    const { deps } = makeDeps({ decider, now: NOW });
    const start = (friendNames: string[], askAgain?: boolean) =>
      startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames, askAgain });

    expect(await start(["Jordan"])).toMatchObject({ kind: "started", inviting: ["Jordan"], skipped: [] });
    await settle(db, deps);

    // Jordan already said no: left out, and reported only as already asked (the no stays private).
    const second = await start(["Jordan", "Sam"]);
    expect(second).toMatchObject({ kind: "started", inviting: ["Sam"], skipped: ["Jordan"] });
    expect(await start(["Jordan"])).toEqual({ kind: "nobody_fits", reasons: ["asked_before"], names: ["Jordan"] });

    // Sam is in a live plan for this event: never a duplicate, even when asked. Buddy gets that
    // plan, so it can say where it stands instead of making up a reason.
    expect(await start(["Sam"], true)).toMatchObject({
      kind: "already_planned",
      plans: [{ planId: (second as { planId: string }).planId, title: "Calvin Harris", status: "working", organizer: "the user", waitingOnUser: false }],
      working: false,
      askedBefore: [],
    });

    // The user insists on Jordan: invited again, with no model veto.
    const picks = calls.pick.length;
    const again = await start(["Jordan"], true);
    expect(again).toMatchObject({ kind: "started", inviting: ["Jordan"], skipped: [] });
    expect(calls.pick).toHaveLength(picks);
    if (again.kind !== "started") throw new Error("not started");
    const invitees = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.planId, again.planId));
    expect(invitees.filter((p) => p.role === "invitee").map((p) => p.userId)).toEqual([jordan]);
    expect(invitees.some((p) => p.userId === sam)).toBe(false);
  });

  it("re-runs on 'another time' and expires quietly when nothing is left", async () => {
    const { db, alex, jordan } = await network();
    const { decider } = fakeDecider();
    const { deps, clock } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, {
      organizerId: alex,
      origin: "chat",
      activity: "Drinks",
      friendNames: ["Jordan"],
      windowEnd: new Date("2026-12-09T07:00:00Z"), // Mon + Tue only
    });
    expect(started).toMatchObject({ kind: "started", times: 2 });
    await settle(db, deps);
    const planId = (started as { planId: string }).planId;
    const first = (await listMyPlans(db, jordan))[0];
    expect(dayOf(first.slot!.start)).toBe("2026-12-07");

    expect(await answer(db, deps, jordan, planId, "another_time")).toEqual({ kind: "reopened" });
    await settle(db, deps);
    const second = (await listMyPlans(db, jordan))[0];
    expect(second.status).toBe("proposed");
    expect(dayOf(second.slot!.start)).toBe("2026-12-08");
    // The re-award reaches both chats as a fresh suggestion naming the new day.
    for (const id of [alex, jordan]) {
      const suggestions = (await listNotices(db, id)).filter((n) => n.kind === "suggestion");
      expect(suggestions).toHaveLength(2);
      expect(suggestions[1].text).toContain("Dec 8");
    }
    expect((await listNotices(db, alex)).some((n) => n.text.startsWith("[reopened]"))).toBe(true);

    // Nobody answers; the new proposal has its own deadline, 2h before Tue 7pm.
    clock.now = new Date("2026-12-09T00:00:00Z");
    const { expireStale } = await import("./coordinator");
    expect(await expireStale(db, deps)).toBe(0);
    clock.now = new Date("2026-12-09T01:30:00Z");
    expect(await expireStale(db, deps)).toBe(1);
    await settle(db, deps);
    expect((await listMyPlans(db, alex))[0].status).toBe("expired");
  });
});

describe("agent network: calendar trouble", () => {
  it("warns instead of quietly treating an unreadable calendar as free", async () => {
    const { db, alex, jordan } = await network();
    await addConcert(db);
    const { decider, calls } = fakeDecider();
    // Jordan's calendar can't be read (e.g. a revoked Google grant).
    const { deps } = makeDeps({ decider, now: NOW, calendars: { [jordan]: null } });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
    await settle(db, deps);
    const forJordan = calls.notice.find((n) => n.userName === "Jordan" && n.kind === "suggestion");
    const forAlex = calls.notice.find((n) => n.userName === "Alex" && n.kind === "suggestion");
    expect(forJordan?.calendarChecked).toBe(false);
    expect(forAlex?.calendarChecked).toBe(true);
    const { templateNotice } = await import("./decide");
    expect(templateNotice(forJordan!)).toContain("couldn't check your calendar");
  });
});

describe("agent network: privacy", () => {
  it("never lets one person's private details or decline reach anyone else", async () => {
    const { db, alex, jordan, sam } = await network({
      profiles: {
        alex: profile({ notes: "CANARY_ALEX keeps a secret" }),
        jordan: profile({ notes: "CANARY_BUDGET_37 max", basics: { ...profile().basics, budgetPerEventUsd: 37 } }),
      },
      cards: { sam: card({ summary: "CANARY_SAM_CARD loves EDM" }) },
    });
    await addConcert(db);
    const { decider, calls } = fakeDecider({
      // Sam's agent says no.
      screen: (input) =>
        input.userName === "Sam"
          ? { interested: false, declineReason: "not_interested", slots: [] }
          : { interested: true, declineReason: null, slots: input.slots.map((s) => ({ slotId: s.slotId, pref: "great" as const })) },
    });
    const { deps } = makeDeps({
      decider,
      now: NOW,
      calendars: { [jordan]: { events: [{ summary: "CANARY_TRIP planning", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } }] } },
    });

    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" });
    // Buddy picked the friends, so Alex isn't told who was asked.
    expect(started).toMatchObject({ kind: "started", inviting: null });
    await settle(db, deps);
    const planId = (started as { planId: string }).planId;

    // The organizer's agent never saw any Full Profile, including its own.
    expect(JSON.stringify([calls.pick, calls.why])).not.toMatch(/CANARY_ALEX|CANARY_BUDGET|CANARY_TRIP|budgetPerEventUsd|basics/);
    // Each invite note was written from that friend's card alone: Sam's card never reached Jordan's.
    const jordanWhy = calls.why.find((w) => w.friend.name === "Jordan");
    expect(JSON.stringify(jordanWhy)).not.toContain("CANARY_SAM_CARD");
    // Screening agents never see the organizer's free-text note.
    expect(JSON.stringify(calls.screen)).not.toContain("WHY_NOTE");
    // Jordan's agent did see Jordan's own private calendar item, privately.
    expect(calls.screen.find((s) => s.userName === "Jordan")?.calendarNotes.join()).toContain("CANARY_TRIP");

    // Nothing private crosses between agents.
    const messages = JSON.stringify(await db.select().from(schema.agentMessages));
    expect(messages).not.toMatch(/CANARY|WHY_NOTE/);
    // Sam's "no" carried no calendar information at all.
    const samBid = (await db.select().from(schema.agentMessages).where(eq(schema.agentMessages.fromUser, sam)))[0];
    expect(samBid.parts[0].data).toEqual({ round: 1, interested: false, declineReason: "not_interested", slots: [] });

    // What Alex can see: Jordan's in, Sam doesn't exist, nothing of Jordan's leaks.
    const { describeStart } = await import("./chat-tools");
    const alexView = JSON.stringify({
      toolResult: describeStart(started),
      plans: await listMyPlans(db, alex),
      notices: await listNotices(db, alex),
      thread: await getThread(db, planId, alex),
      context: await noticesForContext(db, alex, 0),
    });
    expect(alexView).toContain("Jordan");
    expect(alexView).not.toMatch(/Sam|CANARY_BUDGET|CANARY_TRIP|great/);
    // Jordan doesn't see Sam either, nor Alex's secret.
    const jordanView = JSON.stringify({ plans: await listMyPlans(db, jordan), notices: await listNotices(db, jordan), thread: await getThread(db, planId, jordan) });
    expect(jordanView).not.toMatch(/Sam|CANARY_ALEX|CANARY_SAM_CARD/);
    // Jordan does see their own Buddy's answer in the thread.
    expect(jordanView).toContain("great");
    // Sam sees nothing, and can't open the thread.
    expect(await listMyPlans(db, sam)).toEqual([]);
    expect(await getThread(db, planId, sam)).toBeNull();
  });

  it("keeps a human's decline private and cancels only when too few are left", async () => {
    const { db, alex, jordan, sam } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" });
    await settle(db, deps);
    const planId = (started as { planId: string }).planId;
    expect((await listMyPlans(db, alex))[0].others.sort()).toEqual(["Jordan", "Sam"]);

    expect(await answer(db, deps, sam, planId, "decline")).toEqual({ kind: "declined" });
    const alexView = await listMyPlans(db, alex);
    expect(alexView[0].others).toEqual(["Jordan"]);
    expect(JSON.stringify(await getThread(db, planId, jordan))).not.toContain("Sam");

    await answer(db, deps, alex, planId, "accept");
    expect((await listMyPlans(db, alex))[0].status).toBe("proposed");
    await answer(db, deps, jordan, planId, "decline");
    expect((await listMyPlans(db, alex))[0].status).toBe("cancelled");
    await settle(db, deps);
    const notice = (await listNotices(db, alex)).at(-1)!;
    expect(notice.text).toContain("[cancelled]");
    expect(notice.text).not.toMatch(/Jordan|Sam/);
  });
});

describe("agent network: answers and late yeses", () => {
  it("ignores an answer to an earlier proposal, and adds a late yes to the same calendar event", async () => {
    const { db, alex, jordan, sam } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps, written, events } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" });
    await settle(db, deps);
    const planId = (started as { planId: string }).planId;

    // A card showing proposal 0 (or any old one) can't accept proposal 1.
    expect(await respondToPlan(db, deps, jordan, planId, "accept", 0)).toEqual({ kind: "stale" });
    expect((await listMyPlans(db, jordan))[0].myStatus).toBe("pending");

    await answer(db, deps, alex, planId, "accept");
    expect(await answer(db, deps, jordan, planId, "accept")).toEqual({ kind: "accepted", confirmed: true });
    await settle(db, deps);
    expect(written).toHaveLength(1);
    expect(events.get(calendarEventIdFor(planId))?.attendeeEmails).toEqual(["jordan@example.com"]);

    // Sam says yes after it's locked in: same event, now with Sam, and one "locked in" each.
    expect(await answer(db, deps, sam, planId, "accept")).toEqual({ kind: "accepted", confirmed: true });
    await settle(db, deps);
    expect(events.size).toBe(1);
    expect(events.get(calendarEventIdFor(planId))?.attendeeEmails.sort()).toEqual(["jordan@example.com", "sam@example.com"]);
    for (const id of [alex, jordan, sam]) {
      expect((await listNotices(db, id)).filter((n) => n.text.startsWith("[confirmed]"))).toHaveLength(1);
    }
  });

  it("closes a proposal answered after its deadline instead of accepting it", async () => {
    const { db, alex, jordan } = await network();
    const { decider } = fakeDecider();
    const { deps, clock, written } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Drinks", friendNames: ["Jordan"] });
    await settle(db, deps);
    const planId = (started as { planId: string }).planId;
    await answer(db, deps, jordan, planId, "accept");
    clock.now = new Date(NOW.getTime() + 3 * 24 * 3600_000);
    expect(await answer(db, deps, alex, planId, "accept")).toEqual({ kind: "expired" });
    await settle(db, deps);
    expect(written).toHaveLength(0);
    expect((await listMyPlans(db, alex))[0].status).toBe("expired");
  });
});

describe("agent network: truthful starts", () => {
  it("reports an existing plan for the event instead of 'nobody fits', and gives Buddy what it needs to answer it", async () => {
    const { db, alex } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    const { describeStart } = await import("./chat-tools");

    // Alex's daily scout starts a plan with both friends. While it's still working Alex can't
    // see it, so a new start is told only that their Buddy is on it, with no names.
    const scouted = await startPlan(db, deps, { organizerId: alex, origin: "scout", eventRef: "tm:calvin" });
    expect(scouted).toMatchObject({ kind: "started" });
    const planId = (scouted as { planId: string }).planId;
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" })).toEqual({
      kind: "already_planned",
      plans: [],
      working: true,
      askedBefore: [],
      matched: [],
    });

    // Once a time works it's waiting on Alex. Asking for Jordan (by a misspelling, with no
    // friends named, or by name) returns that plan with its proposal, not a made-up reason.
    await settle(db, deps);
    const expected = {
      kind: "already_planned",
      plans: [{ planId, status: "proposed", organizer: "the user", waitingOnUser: true, proposal: 1, friendsGoing: ["Jordan", "Sam"] }],
      working: false,
    };
    const unnamed = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" });
    expect(unnamed).toMatchObject(expected);
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordn"] })).toMatchObject({
      ...expected,
      matched: [{ asked: "Jordn", name: "Jordan Lee" }],
    });
    const told = describeStart(unnamed).content;
    expect(told).toContain(`plan_id ${planId} and proposal 1`);
    expect(told).not.toMatch(/cards/);

    // Buddy can lock Alex in with exactly that.
    expect(await respondToPlan(db, deps, alex, planId, "accept", 1)).toEqual({ kind: "accepted", confirmed: false });
  });

  it("reports the existing plan even when the user is at the 3-plan cap", async () => {
    const { db, alex } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    const first = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Sam"] });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Drinks", friendNames: ["Sam"] });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] })).toMatchObject({
      kind: "already_planned",
      plans: [{ planId: (first as { planId: string }).planId }],
    });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Hike", friendNames: ["Jordan"] })).toEqual({ kind: "too_many_active" });
  });

  it("never tells friends in a plan that's still going apart by how they answered", async () => {
    const { db, alex } = await network();
    await addConcert(db);
    // Sam's agent passes; Jordan's says yes. The plan keeps going for Jordan.
    const { decider } = fakeDecider({
      screen: (input) =>
        input.userName === "Sam"
          ? { interested: false, declineReason: "not_interested", slots: [] }
          : { interested: true, declineReason: null, slots: input.slots.map((s) => ({ slotId: s.slotId, pref: "ok" as const })) },
    });
    const { deps } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan", "Sam"] });
    const planId = (started as { planId: string }).planId;
    // Bids are in, nothing awarded yet: both are simply in that plan, and nobody is "already asked".
    const { bid } = await import("./participant");
    for (const p of await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"))) await bid(db, deps, planId, p.userId, 1);
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan", "Sam"] })).toEqual({
      kind: "already_planned",
      plans: [expect.objectContaining({ planId, friendsGoing: [] })],
      working: false,
      askedBefore: [],
      matched: [],
    });
  });

  it("sees a friend's plan the user was shown, but never one they haven't been shown yet", async () => {
    // Jordan organizes; Alex is invited.
    for (const shown of [false, true]) {
      const { db, alex, jordan } = await network();
      await addConcert(db);
      const { decider } = fakeDecider();
      const { deps } = makeDeps({ decider, now: NOW });
      const theirs = await startPlan(db, deps, { organizerId: jordan, origin: "chat", eventRef: "tm:calvin", friendNames: ["Alex"] });
      expect(theirs).toMatchObject({ kind: "started" });
      if (shown) await settle(db, deps);

      const mine = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
      if (shown) {
        expect(mine).toMatchObject({
          kind: "already_planned",
          plans: [{ planId: (theirs as { planId: string }).planId, organizer: "Jordan", waitingOnUser: true, proposal: 1 }],
        });
      } else {
        // Nothing about Jordan's invite leaks before Alex's Buddy surfaces it.
        expect(mine).toMatchObject({ kind: "started", inviting: ["Jordan"], alreadyPlanned: [] });
      }
    }
  });

  it("says which reason left everyone out: cards, or the organizer's agent passing", async () => {
    const notEdm = card({ notInto: ["EDM"] });
    const { db, alex } = await network({ cards: { jordan: notEdm, sam: notEdm } });
    await addConcert(db);
    const { decider, calls } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" })).toEqual({
      kind: "nobody_fits",
      reasons: ["cards_rule_out"],
      names: [],
    });
    // Named, the user's call stands: no card check and no model veto.
    decider.pickFriends = async () => ({ invite: [] });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] })).toMatchObject({
      kind: "started",
      inviting: ["Jordan"],
    });
    expect(calls.pick).toHaveLength(0);
    // Unnamed, with the agent passing on everyone it could ask.
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner" })).toEqual({
      kind: "nobody_fits",
      reasons: ["agent_passed"],
      names: [],
    });
  });

  it("can't tell a friend who said no from one who never answered", async () => {
    const { db, alex, jordan, sam } = await network();
    await addConcert(db);
    // Jordan's agent passes; Sam's never answers (its bid fails for good).
    const { decider } = fakeDecider({
      screen: (input) =>
        input.userName === "Jordan"
          ? { interested: false, declineReason: "not_interested", slots: [] }
          : { interested: true, declineReason: null, slots: input.slots.map((s) => ({ slotId: s.slotId, pref: "ok" as const })) },
    });
    const { deps } = makeDeps({ decider, now: NOW });
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan", "Sam"] });
    const planId = (started as { planId: string }).planId;
    const { bid, bidFailed } = await import("./participant");
    await bid(db, deps, planId, jordan, 1);
    await bidFailed(db, planId, sam, 1);
    await settle(db, deps);
    expect((await listMyPlans(db, alex))[0].status).toBe("expired");

    const again = (name: string) => startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: [name] });
    expect(await again("Jordan")).toEqual({ kind: "nobody_fits", reasons: ["asked_before"], names: ["Jordan"] });
    expect(await again("Sam")).toEqual({ kind: "nobody_fits", reasons: ["asked_before"], names: ["Sam"] });
  });

  it("treats a quiet scout ask the same whether the friend said no or never answered", async () => {
    for (const outcome of ["no", "timeout"] as const) {
      const { db, alex, jordan } = await network({ cards: { sam: card({ notInto: ["EDM"] }) } });
      await addConcert(db);
      const { decider } = fakeDecider({ screen: () => ({ interested: false, declineReason: "not_interested", slots: [] }) });
      const { deps } = makeDeps({ decider, now: NOW });
      const scouted = await startPlan(db, deps, { organizerId: alex, origin: "scout", eventRef: "tm:calvin" });
      const planId = (scouted as { planId: string }).planId;
      const { bid, bidFailed } = await import("./participant");
      if (outcome === "no") await bid(db, deps, planId, jordan, 1);
      else await bidFailed(db, planId, jordan, 1);
      await settle(db, deps);
      // Buddy picking: held back either way, with the same reasons.
      expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" })).toEqual({
        kind: "nobody_fits",
        reasons: ["asked_before", "cards_rule_out"],
        names: [],
      });
      // Named: Jordan never heard of the scout's plan, so this is a first ask.
      expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] })).toMatchObject({
        kind: "started",
        inviting: ["Jordan"],
      });
    }
  });

  it("keeps the earlier reasons when the agent passes on the rest", async () => {
    const { db, alex } = await network({ cards: { sam: card({ notInto: ["EDM"] }) } });
    await addConcert(db);
    const { decider } = fakeDecider();
    decider.pickFriends = async () => ({ invite: [] });
    const { deps } = makeDeps({ decider, now: NOW });
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin" })).toEqual({
      kind: "nobody_fits",
      reasons: ["cards_rule_out", "agent_passed"],
      names: [],
    });
  });

  it("explains a named friend held by background work, without naming anyone in it", async () => {
    const { db, alex, sam } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    const { describeStart } = await import("./chat-tools");
    // Alex's scout is quietly asking Jordan only.
    await startPlan(db, deps, { organizerId: alex, origin: "scout", eventRef: "tm:calvin" });
    await db.delete(schema.planParticipants).where(eq(schema.planParticipants.userId, sam));
    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan", "Sam"] });
    expect(started).toMatchObject({ kind: "started", inviting: ["Sam"], alreadyPlanned: [], alsoWorking: true });
    expect(describeStart(started).content).toMatch(/already working on this event with them in the background/);
  });

  it("never takes a different first character for a typo, whatever the script", async () => {
    const { matchFriend } = await import("./coordinator");
    expect(matchFriend([{ name: "𠀀田太郎" }], "𠀁田太郎").friends).toEqual([]);
    expect(matchFriend([{ name: "Jarmar Ledesma" }], "Jamar").friends).toHaveLength(1);
  });

  it("refuses more names than Buddy can invite at once, instead of dropping some", async () => {
    const { runPlanTool } = await import("./chat-tools");
    const { db } = await network();
    const user = { id: "00000000-0000-0000-0000-000000000000", name: "Alex", city: "SF" };
    const ctx = { toolUseId: "t1", historyLength: 0, generation: 0, userTexts: [] };
    const out = await runPlanTool(db, user, "make_plan_with_friends", { activity: "Dinner", friends: ["a", "b", "c", "d", "e", "f", "g"] }, ctx);
    expect(out).toMatchObject({ isError: true });
  });

  it("words each reason for Buddy without blaming the wrong thing", async () => {
    const { describeStart } = await import("./chat-tools");
    const text = (reasons: ("asked_before" | "cards_rule_out" | "agent_passed")[], names: string[] = []) =>
      describeStart({ kind: "nobody_fits", reasons, names }).content;
    expect(text(["asked_before"], ["Jordan"])).toMatch(/Jordan was already asked about this event.*ask_again: true/);
    expect(text(["asked_before"], ["Jordan"])).not.toMatch(/cards|said no|declined/);
    expect(text(["asked_before"])).not.toMatch(/cards|ask_again/);
    expect(text(["cards_rule_out"])).toMatch(/cards say they're not into/);
    expect(text(["agent_passed"])).toMatch(/good fit/);
    expect(describeStart({ kind: "organizer_unavailable", reason: "busy" }).content).toContain("even_if_busy: true");
    expect(describeStart({ kind: "no_times", reason: "window" }).content).not.toContain("even_if_busy");
  });
});

describe("agent network: going ahead when the organizer is busy", () => {
  it("starts a fixed-time event over the organizer's own conflict once they say so", async () => {
    const { db, alex } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW, calendars: { [alex]: { busy: [busyAt("2026-12-10", 21)] } } });
    const start = (ignoreOrganizerCalendar?: boolean) =>
      startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"], ignoreOrganizerCalendar });
    expect(await start()).toEqual({ kind: "organizer_unavailable", reason: "busy" });
    expect(await start(true)).toMatchObject({ kind: "started", inviting: ["Jordan"] });
    await settle(db, deps);
    expect((await listMyPlans(db, alex))[0]).toMatchObject({ status: "proposed", canRespond: true });
  });

  it("keeps the organizer's busy times in every round of a flexible plan", async () => {
    const { db, alex, jordan } = await network();
    const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    const { decider } = fakeDecider();
    const { deps } = makeDeps({
      decider,
      now: NOW,
      calendars: {
        // Alex is busy every evening this week.
        [alex]: { busy: week.map((d) => busyAt(d)) },
        // Round 1 offers Mon, Wed, Thu, Sat, Sun: Jordan can't do any of them.
        [jordan]: { busy: ["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-12", "2026-12-13"].map((d) => busyAt(d)) },
      },
    });
    const start = (ignoreOrganizerCalendar?: boolean) =>
      startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Jordan"], ignoreOrganizerCalendar });
    expect(await start()).toEqual({ kind: "no_times", reason: "busy" });
    expect(await start(true)).toMatchObject({ kind: "started", times: 5 });
    await settle(db, deps);
    const [plan] = await db.select().from(schema.plans);
    expect(plan.organizerCalendarIgnored).toBe(true);
    expect(plan.round).toBe(2);
    expect(plan.status).toBe("proposed");
    expect(["2026-12-08", "2026-12-11"]).toContain(dayOf(plan.finalStart!));
  });
});

describe("agent network: an event from JamBase", () => {
  async function planned() {
    const { db, alex, jordan } = await network();
    const event = await addConcert(db);
    await db.update(schema.events).set({ source: "jambase", externalId: "jambase:1", url: "https://link.dice.fm/x" }).where(eq(schema.events.id, event.id));
    const { decider } = fakeDecider();
    const { deps, written } = makeDeps({ decider, now: NOW });
    return { db, alex, jordan, event, deps, written };
  }
  const takeDown = (db: Db, id: string) => db.update(schema.events).set({ tags: ["concert", "unavailable"] }).where(eq(schema.events.id, id));

  it("starts no plan for one that was taken down", async () => {
    const { db, alex, event, deps } = await planned();
    await takeDown(db, event.id);
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "jambase:1" })).toEqual({ kind: "event_not_found" });
  });

  it("writes the credit, and a warning if it was taken down after everyone agreed", async () => {
    const { db, alex, jordan, event, deps, written } = await planned();
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "jambase:1", friendNames: ["Jordan"] });
    await settle(db, deps);
    const planId = (await listMyPlans(db, alex))[0].id;
    await takeDown(db, event.id);
    expect((await listMyPlans(db, alex))[0].event?.unavailable).toBe(true);
    await answer(db, deps, jordan, planId, "accept");
    await answer(db, deps, alex, planId, "accept");
    await settle(db, deps);
    expect(written).toHaveLength(1);
    const { id, description } = written[0][1];
    expect(description).toBe(
      "Tickets / RSVP: https://link.dice.fm/x\nThis event may have changed or been cancelled. Check the link before you go.\nPlanned by your Buddies.\nConcert data by JamBase",
    );
    // What the Calendar tab reads back from Google.
    expect(findJamBasePlanLink({ id, description, start: {} } as never)).toBe("https://link.dice.fm/x");
  });
});

describe("agent network: review fixes", () => {
  it("refuses 'another time' on a fixed-time event without changing anything", async () => {
    const { db, alex, jordan } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
    await settle(db, deps);
    const planId = (await listMyPlans(db, alex))[0].id;

    expect(await answer(db, deps, jordan, planId, "another_time")).toEqual({ kind: "cannot_reopen" });
    const [mine] = await listMyPlans(db, jordan);
    expect(mine).toMatchObject({ status: "proposed", myStatus: "pending", canRespond: true });
    expect((await db.select().from(schema.chatNotices)).every((n) => n.status !== "acted")).toBe(true);
  });

  it("tells a late yes it's on the calendar only once a write has included them", async () => {
    const { db, alex, jordan, sam } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps, written } = makeDeps({ decider, now: NOW });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan", "Sam"] });
    await settle(db, deps);
    const planId = (await listMyPlans(db, alex))[0].id;
    await answer(db, deps, alex, planId, "accept");
    await answer(db, deps, jordan, planId, "accept");

    // Sam says yes while the first write (Alex and Jordan only) is in flight, and the write
    // that would add Sam fails for good.
    const write = deps.writeCalendarEvent;
    let lateYes = true;
    deps.writeCalendarEvent = async (...args) => {
      if (lateYes) {
        lateYes = false;
        await answer(db, deps, sam, planId, "accept");
        return write(...args);
      }
      throw new Error("Google is down");
    };
    for (let i = 0; i < 6; i++) {
      await settle(db, deps);
      deps.now = () => new Date(NOW.getTime() + (i + 1) * 3600_000);
    }

    expect(written[0][1].attendeeEmails).toEqual(["jordan@example.com"]);
    const samConfirmed = (await listNotices(db, sam)).filter((n) => n.text.startsWith("[confirmed"));
    expect(samConfirmed).toHaveLength(1);
    expect(samConfirmed[0].text).toContain("couldn't confirm it made it onto the calendar");
  });

  it("after a chat reset, shows and tells Buddy nothing from before, but keeps the plans", async () => {
    const { db, alex, jordan } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
    await settle(db, deps);
    const planId = (await listMyPlans(db, alex))[0].id;
    await answer(db, deps, alex, planId, "accept");
    expect(await listNotices(db, jordan)).not.toEqual([]);

    // Even Jordan's invite, still waiting on an answer, leaves the chat and Buddy's context.
    await hideAllNotices(db, alex);
    await hideAllNotices(db, jordan);
    for (const who of [alex, jordan]) {
      expect(await listNotices(db, who)).toEqual([]);
      expect(await noticesForContext(db, who, 0)).toBeNull();
    }
    // The plan itself is untouched: Jordan can still answer, and Buddy can list it when asked.
    const [open] = await listMyPlans(db, jordan);
    expect(open).toMatchObject({ id: planId, canRespond: true, myStatus: "pending", origin: "chat" });

    // News that happens after the reset still shows up.
    await answer(db, deps, jordan, planId, "accept");
    await settle(db, deps);
    const after = await listNotices(db, alex);
    expect(after).toHaveLength(1);
    expect(after[0].text).toContain("confirmed");
    expect(await noticesForContext(db, alex, 0)).toContain("the user is the organizer: they asked you for it in chat");
  });

  it("lists plans still waiting on an answer first, so the limit never hides one", async () => {
    const { db, alex, jordan } = await network();
    const window = { windowStart: NOW, windowEnd: new Date(NOW.getTime() + 86400_000), expiresAt: new Date(NOW.getTime() + 86400_000) };
    const [open, newer] = await db
      .insert(schema.plans)
      .values([
        { organizerId: alex, origin: "chat", kind: "flexible", title: "Open invite", status: "proposed", updatedAt: NOW, ...window },
        { organizerId: alex, origin: "chat", kind: "flexible", title: "Already answered", status: "confirmed", updatedAt: new Date(NOW.getTime() + 3600_000), ...window },
      ])
      .returning();
    await db.insert(schema.planParticipants).values([
      { planId: open.id, userId: jordan, role: "invitee", attending: true, humanStatus: "pending" },
      { planId: newer.id, userId: jordan, role: "invitee", attending: true, humanStatus: "accepted" },
    ]);
    expect((await listMyPlans(db, jordan, 1)).map((p) => p.title)).toEqual(["Open invite"]);
    expect((await listMyPlans(db, jordan)).map((p) => p.title)).toEqual(["Open invite", "Already answered"]);
  });

  it("tells Buddy who organized a plan and whether the daily scout found it", () => {
    expect(howItStarted({ origin: "scout", role: "organizer", organizerName: "Jarmar" })).toContain(
      "the user is the organizer, but didn't ask for it: your daily scout found this event",
    );
    expect(howItStarted({ origin: "scout", role: "invitee", organizerName: "Jarmar" })).toBe(
      "their friend Jarmar is the organizer: Jarmar's Buddy found this event on its daily scout and invited the user",
    );
    expect(howItStarted({ origin: "chat", role: "invitee", organizerName: "Alex" })).toContain("their friend Alex is the organizer");
  });

  it("never pairs an older notice's text with a newer proposal's number", async () => {
    const { db, alex, jordan } = await network();
    await addConcert(db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW });
    await startPlan(db, deps, { organizerId: alex, origin: "chat", eventRef: "tm:calvin", friendNames: ["Jordan"] });
    await settle(db, deps);
    const planId = (await listMyPlans(db, alex))[0].id;
    // As if the time changed since Jordan's notice was written.
    await db.update(schema.plans).set({ proposal: 2 }).where(eq(schema.plans.id, planId));

    const context = await noticesForContext(db, jordan, 0);
    expect(context).not.toContain("awaiting their answer to proposal");
    expect(context).toContain("haven't seen proposal 2");
  });
});
