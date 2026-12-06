import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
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

    // A typo is never guessed: Buddy gets the real names back to retry with.
    expect(await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Alx"] })).toEqual({
      kind: "unknown_friends",
      names: ["Alx"],
      known: expect.arrayContaining(["Alex Rivera", "Sam Park"]),
    });

    const started = await startPlan(db, deps, { organizerId: alex, origin: "chat", activity: "Dinner", friendNames: ["Alex Rivera"] });
    expect(started).toMatchObject({ kind: "started", inviting: ["Alex"] });
    const invitees = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"));
    expect(invitees.map((p) => p.userId)).toEqual([jordan]);
    expect(calls.pick.at(-1)?.friends.map((f) => f.name)).toEqual(["Alex"]);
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

    // Jordan already said no: left out (and reported as skipped, without a reason).
    expect(await start(["Jordan", "Sam"])).toMatchObject({ kind: "started", inviting: ["Sam"], skipped: ["Jordan"] });
    expect(await start(["Jordan"])).toEqual({ kind: "nobody_fits" });

    // Sam is in a live plan for this event: never a duplicate, even when asked.
    expect(await start(["Sam"], true)).toEqual({ kind: "already_planned" });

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
