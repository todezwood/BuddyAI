import { and, eq, inArray, lt, or } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { PlanSlot } from "@/lib/db/schema";
import { getFriendCards } from "@/lib/friends/store";
import { log } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { checkAvailability } from "./calendar";
import { firstName } from "./decide";
import type { AgentDeps } from "./deps";
import { enqueue, type Tx } from "./queue";
import {
  activePlanCount,
  getParticipants,
  getPlan,
  getUserNames,
  lockPlan,
  planBrief,
  postMessage,
  type Participant,
  type Plan,
} from "./store";
import { award, generateCandidates, MAX_ROUNDS, nextRound, scoreSlots, slotKey, type ScoredSlot } from "./slots";

// The Coordinator: plain code that mediates every plan. It runs a contract-net round with each
// participant's own agent (call for bids on candidate slots → collect bids → award a slot),
// owns the plan's state machine, and is the only thing that ever sees everyone's bids.

const ROUND_TIMEOUT_MS = 10 * 60 * 1000;
const PROPOSAL_TTL_MS = 48 * 60 * 60 * 1000;
const LEAD_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_PLANS = 3;
const MAX_INVITES = 6;
const DEFAULT_WINDOW_DAYS = 7;

export type StartPlanInput = {
  organizerId: string;
  origin: "chat" | "scout";
  // A specific event (events.id or externalId such as "luma:evt-123"), or a flexible plan.
  eventRef?: string | null;
  activity?: string | null;
  windowStart?: Date | null;
  windowEnd?: Date | null;
  startHour?: number | null;
  durationMinutes?: number | null;
  // Friends the organizer asked for by name; otherwise the organizer's agent picks.
  friendNames?: string[] | null;
};

export type StartPlanResult =
  // inviting names only the friends the organizer asked for by name. When the organizer's agent
  // picked from cards it's null: naming them would later reveal who said no.
  | { kind: "started"; planId: string; inviting: string[] | null; times: number }
  | { kind: "needs_friends" }
  | { kind: "unknown_friends"; names: string[] }
  | { kind: "nobody_fits" }
  | { kind: "event_not_found" }
  | { kind: "event_passed" }
  | { kind: "organizer_unavailable"; reason: "busy" | "away" }
  | { kind: "no_times" }
  | { kind: "too_many_active" };

function matchesWord(text: string, needle: string) {
  const a = text.toLowerCase();
  const b = needle.toLowerCase().trim();
  return b.length > 2 && (a.includes(b) || b.includes(a));
}

async function organizerFreeSlots(db: Db, deps: AgentDeps, plan: Pick<Plan, "organizerId" | "windowStart" | "windowEnd" | "startHour" | "durationMinutes">) {
  const profile = await getFullProfile(db, plan.organizerId);
  const all = generateCandidates({
    windowStart: plan.windowStart!,
    windowEnd: plan.windowEnd!,
    startHour: plan.startHour ?? 19,
    durationMinutes: plan.durationMinutes,
    now: deps.now(),
    weeknights: profile?.basics.weeknights ?? true,
    weekends: profile?.basics.weekends ?? true,
  });
  const availability = await checkAvailability(deps.calendar, plan.organizerId, all);
  return {
    slots: availability.slots.filter((s) => s.verdict === "free" || s.verdict === "unknown").map(({ start, end }) => ({ start, end })),
    connected: availability.connected,
  };
}

export async function startPlan(db: Db, deps: AgentDeps, input: StartPlanInput): Promise<StartPlanResult> {
  const now = deps.now();
  if ((await activePlanCount(db, input.organizerId)) >= MAX_ACTIVE_PLANS) return { kind: "too_many_active" };

  const friends = await getFriendCards(db, input.organizerId);
  if (!friends.length) return { kind: "needs_friends" };

  let namedIds: string[] | null = null;
  if (input.friendNames?.length) {
    const unknown: string[] = [];
    namedIds = [];
    for (const raw of input.friendNames) {
      const name = raw.trim().toLowerCase();
      const hit = friends.find((f) => f.name.toLowerCase() === name || firstName(f.name).toLowerCase() === name);
      if (hit) namedIds.push(hit.userId);
      else unknown.push(raw);
    }
    if (unknown.length) return { kind: "unknown_friends", names: unknown };
  }

  // The plan's shape: a fixed-time event, or a flexible activity over a window.
  let event: typeof schema.events.$inferSelect | undefined;
  if (input.eventRef) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(input.eventRef);
    [event] = await db
      .select()
      .from(schema.events)
      .where(isUuid ? eq(schema.events.id, input.eventRef) : eq(schema.events.externalId, input.eventRef));
    if (!event) return { kind: "event_not_found" };
    if (event.startAt.getTime() < now.getTime() + LEAD_MS) return { kind: "event_passed" };
  }
  const durationMinutes =
    input.durationMinutes ??
    (event?.endAt ? Math.round((event.endAt.getTime() - event.startAt.getTime()) / 60_000) : 120);
  const shape = {
    organizerId: input.organizerId,
    windowStart: input.windowStart ?? now,
    windowEnd: input.windowEnd ?? new Date(now.getTime() + DEFAULT_WINDOW_DAYS * 24 * 3600_000),
    startHour: input.startHour ?? 19,
    durationMinutes,
  };

  let candidates: PlanSlot[];
  let organizerCalendar: boolean;
  if (event) {
    const slot = { start: event.startAt.toISOString(), end: new Date(event.startAt.getTime() + durationMinutes * 60_000).toISOString() };
    const mine = await checkAvailability(deps.calendar, input.organizerId, [slot]);
    const verdict = mine.slots[0].verdict;
    if (verdict === "busy" || verdict === "away") return { kind: "organizer_unavailable", reason: verdict };
    candidates = [slot];
    organizerCalendar = mine.connected;
  } else {
    const free = await organizerFreeSlots(db, deps, shape);
    candidates = nextRound(free.slots, []);
    organizerCalendar = free.connected;
    if (!candidates.length) return { kind: "no_times" };
  }

  const title = event?.title ?? input.activity?.trim() ?? "Hang out";
  const brief = await planBrief(db, {
    kind: event ? "event" : "flexible",
    title,
    activity: input.activity ?? null,
    durationMinutes,
    eventId: event?.id ?? null,
  } as Plan);

  // Friends who could possibly come: never re-invite someone to an event they're already
  // part of, and (when the agent is choosing) never someone whose card rules it out.
  let already = new Set<string>();
  if (event) {
    const rows = await db
      .select({ userId: schema.planParticipants.userId })
      .from(schema.planParticipants)
      .innerJoin(schema.plans, eq(schema.plans.id, schema.planParticipants.planId))
      .where(and(eq(schema.plans.eventId, event.id), eq(schema.plans.organizerId, input.organizerId)));
    already = new Set(rows.map((r) => r.userId));
  }
  const topics = [title, input.activity ?? "", ...(event?.tags ?? [])].filter(Boolean);
  const eligible = friends.filter((f) => {
    if (already.has(f.userId)) return false;
    if (namedIds) return namedIds.includes(f.userId);
    return !f.card.notInto.some((no) => topics.some((t) => matchesWord(t, no)));
  });
  if (!eligible.length) return { kind: "nobody_fits" };

  const organizerName = (await getUserNames(db, [input.organizerId])).get(input.organizerId)?.name ?? "A friend";
  // Short ids the model can copy reliably, mapped back to user ids in code.
  const shortIds = new Map(eligible.map((f, i) => [`f${i}`, f.userId]));
  const pick = await deps.decider.pickFriends({
    plan: brief,
    organizerName: firstName(organizerName),
    friends: eligible.map((f, i) => ({ id: `f${i}`, name: firstName(f.name), card: f.card })),
    namedIds: namedIds ? eligible.flatMap((f, i) => (namedIds.includes(f.userId) ? [`f${i}`] : [])) : null,
  });
  const invites = [
    ...new Map(
      pick.invite
        .filter((i) => shortIds.has(i.friendId))
        .map((i) => [shortIds.get(i.friendId)!, { userId: shortIds.get(i.friendId)!, why: i.why.replace(/\s+/g, " ").trim().slice(0, 280) }]),
    ).values(),
  ].slice(0, MAX_INVITES);
  if (!invites.length) return { kind: "nobody_fits" };

  const expiresAt = event ? new Date(event.startAt.getTime() - LEAD_MS) : shape.windowEnd;
  const planId = await db.transaction(async (tx) => {
    const [plan] = await tx
      .insert(schema.plans)
      .values({
        organizerId: input.organizerId,
        origin: input.origin,
        kind: event ? "event" : "flexible",
        eventId: event?.id ?? null,
        title,
        activity: input.activity ?? null,
        windowStart: event ? null : shape.windowStart,
        windowEnd: event ? null : shape.windowEnd,
        startHour: event ? null : shape.startHour,
        durationMinutes,
        candidates,
        roundDeadline: new Date(now.getTime() + ROUND_TIMEOUT_MS),
        expiresAt,
      })
      .returning();
    await tx.insert(schema.planParticipants).values([
      { planId: plan.id, userId: input.organizerId, role: "organizer", taskState: "working", interested: true, calendarChecked: organizerCalendar },
      ...invites.map((i) => ({ planId: plan.id, userId: i.userId, role: "invitee" as const, why: i.why })),
    ]);
    await callForBids(tx, plan, invites.map((i) => i.userId), candidates, 1, firstName(organizerName), brief, now);
    return plan.id;
  });

  const names = await getUserNames(db, invites.map((i) => i.userId));
  log("agents", "plan started", { plan: planId, origin: input.origin, kind: event ? "event" : "flexible", invited: invites.length, times: candidates.length });
  return {
    kind: "started",
    planId,
    inviting: namedIds ? invites.map((i) => firstName(names.get(i.userId)?.name ?? "")) : null,
    times: candidates.length,
  };
}

async function callForBids(
  tx: Tx,
  plan: Plan,
  inviteeIds: string[],
  slots: PlanSlot[],
  round: number,
  organizerName: string,
  brief: Awaited<ReturnType<typeof planBrief>>,
  now: Date,
) {
  const parts = await getParticipants(tx, plan.id);
  for (const userId of inviteeIds) {
    await postMessage(tx, {
      planId: plan.id,
      kind: "call_for_bids",
      role: "coordinator",
      toUser: userId,
      taskId: parts.find((p) => p.userId === userId)?.taskId,
      round,
      data: { round, plan: brief, organizerName, slots },
      dedupeKey: `cfb:${plan.id}:${userId}:${round}`,
    });
    await enqueue(tx, { kind: "bid", userId, planId: plan.id, payload: { round }, dedupeKey: `bid:${plan.id}:${userId}:${round}` });
  }
  await enqueue(tx, {
    kind: "tally",
    planId: plan.id,
    dedupeKey: `tally:${plan.id}:${round}:timeout`,
    runAfter: new Date(now.getTime() + ROUND_TIMEOUT_MS),
  });
}

// ---- Tally: decide what happens after bids come in ----

type Decision =
  | { action: "wait" }
  | { action: "award"; best: ScoredSlot }
  | { action: "next_round" }
  | { action: "expire" };

function decide(plan: Plan, parts: Participant[], now: Date): Decision {
  const invitees = parts.filter((p) => p.role === "invitee");
  const pending = invitees.filter((p) => p.taskState === "submitted" || p.taskState === "working");
  if (pending.length && plan.roundDeadline && now < plan.roundDeadline) return { action: "wait" };

  const bids = invitees
    .filter((p) => p.interested && p.bidRound === plan.round && p.bid)
    .map((p) => ({ userId: p.userId, slots: p.bid! }));
  const best = award(scoreSlots(plan.candidates, bids), plan.minAccepts - 1);
  if (best) return { action: "award", best };

  const stillInterested = invitees.filter((p) => p.interested && p.taskState !== "failed" && p.humanStatus !== "declined");
  if (plan.kind === "flexible" && plan.round < MAX_ROUNDS && stillInterested.length >= plan.minAccepts - 1) {
    return { action: "next_round" };
  }
  return { action: "expire" };
}

export async function tally(db: Db, deps: AgentDeps, planId: string): Promise<void> {
  const before = await getPlan(db, planId);
  if (!before || (before.status !== "screening" && before.status !== "negotiating")) return;
  const now = deps.now();
  const first = decide(before, await getParticipants(db, planId), now);
  if (first.action === "wait") return;

  // Network calls (the organizer's calendar) happen before taking the lock.
  let more: PlanSlot[] | null = null;
  if (first.action === "next_round") {
    const tried = [...before.tried, ...before.candidates];
    more = nextRound((await organizerFreeSlots(db, deps, before)).slots, tried);
  }

  const outcome = await db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    if (!plan || plan.round !== before.round || (plan.status !== "screening" && plan.status !== "negotiating")) return "stale";
    const parts = await getParticipants(tx, planId);
    const decision = decide(plan, parts, now);
    if (decision.action === "wait") return "wait";
    if (decision.action === "award") return applyAward(tx, plan, parts, decision.best, now);
    if (decision.action === "next_round") {
      if (more === null) return "retry";
      if (!more.length) return applyExpire(tx, plan, parts);
      return applyNextRound(tx, plan, parts, more, now);
    }
    return applyExpire(tx, plan, parts);
  });
  if (outcome === "retry") await enqueue(db, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
}

async function applyAward(tx: Tx, plan: Plan, parts: Participant[], best: ScoredSlot, now: Date) {
  const start = new Date(best.slot.start);
  const proposal = plan.proposal + 1;
  const expiresAt = new Date(Math.min(plan.expiresAt.getTime(), now.getTime() + PROPOSAL_TTL_MS, start.getTime() - LEAD_MS));
  await tx
    .update(schema.plans)
    .set({
      status: "proposed",
      proposal,
      finalStart: start,
      finalEnd: new Date(best.slot.end),
      tried: [...plan.tried, ...plan.candidates],
      expiresAt,
      updatedAt: now,
    })
    .where(eq(schema.plans.id, plan.id));
  const attending = [plan.organizerId, ...best.attendees];
  for (const p of parts) {
    if (p.role === "invitee" && (p.taskState === "submitted" || p.taskState === "working")) {
      // Didn't answer in time: out of this plan.
      await tx.update(schema.planParticipants).set({ taskState: "failed" }).where(and(eq(schema.planParticipants.planId, plan.id), eq(schema.planParticipants.userId, p.userId)));
    }
  }
  await tx
    .update(schema.planParticipants)
    .set({ attending: true, taskState: "input_required", humanStatus: "pending" })
    .where(and(eq(schema.planParticipants.planId, plan.id), inArray(schema.planParticipants.userId, attending)));
  await postMessage(tx, {
    planId: plan.id,
    kind: "award",
    role: "coordinator",
    round: plan.round,
    data: { round: plan.round, slot: best.slot, attendeeCount: attending.length },
    dedupeKey: `award:${plan.id}:${proposal}`,
  });
  for (const userId of attending) {
    await enqueue(tx, {
      kind: "surface",
      userId,
      planId: plan.id,
      payload: { kind: "suggestion", seq: proposal },
      dedupeKey: `surface:${plan.id}:${userId}:suggestion:${proposal}`,
    });
  }
  log("agents", "plan awarded", {
    plan: plan.id,
    round: plan.round,
    attendees: attending.length,
    score: best.score,
    candidates: plan.candidates.length,
    ms: now.getTime() - plan.createdAt.getTime(),
  });
  return "awarded";
}

async function applyNextRound(tx: Tx, plan: Plan, parts: Participant[], slots: PlanSlot[], now: Date) {
  const round = plan.round + 1;
  const updated = {
    ...plan,
    round,
    status: "negotiating" as const,
    candidates: slots,
    tried: [...plan.tried, ...plan.candidates],
    roundDeadline: new Date(now.getTime() + ROUND_TIMEOUT_MS),
  };
  await tx
    .update(schema.plans)
    .set({ round, status: "negotiating", candidates: slots, tried: updated.tried, roundDeadline: updated.roundDeadline, finalStart: null, finalEnd: null, updatedAt: now })
    .where(eq(schema.plans.id, plan.id));
  const bidders = parts.filter((p) => p.role === "invitee" && p.interested && p.taskState !== "failed" && p.humanStatus !== "declined").map((p) => p.userId);
  await tx
    .update(schema.planParticipants)
    .set({ taskState: "submitted", attending: false })
    .where(and(eq(schema.planParticipants.planId, plan.id), inArray(schema.planParticipants.userId, bidders)));
  await tx
    .update(schema.planParticipants)
    .set({ attending: false, taskState: "working" })
    .where(and(eq(schema.planParticipants.planId, plan.id), eq(schema.planParticipants.userId, plan.organizerId)));
  const names = await getUserNames(tx, [plan.organizerId]);
  await callForBids(tx, updated, bidders, slots, round, firstName(names.get(plan.organizerId)?.name ?? ""), await planBrief(tx, plan), now);
  log("agents", "next round", { plan: plan.id, round, times: slots.length, bidders: bidders.length });
  return "next_round";
}

// Ends a plan quietly. Only people who already knew about it hear that it didn't work out,
// and the message never says who couldn't make it.
async function applyExpire(tx: Tx, plan: Plan, parts: Participant[]) {
  await tx.update(schema.plans).set({ status: "expired", updatedAt: new Date() }).where(eq(schema.plans.id, plan.id));
  await tx
    .update(schema.planParticipants)
    .set({ taskState: "canceled", attending: false })
    .where(and(eq(schema.planParticipants.planId, plan.id), inArray(schema.planParticipants.taskState, ["submitted", "working", "input_required"])));
  await postMessage(tx, { planId: plan.id, kind: "expired", role: "coordinator", round: plan.round, data: {}, dedupeKey: `expired:${plan.id}` });
  await notifyKnowers(tx, plan, parts, "expired");
  log("agents", "plan expired", { plan: plan.id, round: plan.round });
  return "expired";
}

async function notifyKnowers(tx: Tx, plan: Plan, parts: Participant[], kind: "expired" | "cancelled" | "reopened", except?: string) {
  for (const p of parts) {
    if (p.userId === except || p.humanStatus === "declined") continue;
    const knows = p.role === "organizer" ? plan.origin === "chat" || plan.finalStart !== null || p.humanStatus !== null : p.humanStatus !== null;
    if (!knows) continue;
    await enqueue(tx, { kind: "surface", userId: p.userId, planId: plan.id, payload: { kind, seq: plan.proposal }, dedupeKey: `surface:${plan.id}:${p.userId}:${kind}:${plan.proposal}` });
  }
}

// ---- The human's answer ----

export type RespondResult =
  | { kind: "accepted"; confirmed: boolean }
  | { kind: "declined" }
  | { kind: "reopened" }
  | { kind: "not_pending" };

export async function respondToPlan(
  db: Db,
  deps: AgentDeps,
  userId: string,
  planId: string,
  decision: "accept" | "decline" | "another_time",
): Promise<RespondResult> {
  const now = deps.now();
  return db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    if (!plan || (plan.status !== "proposed" && plan.status !== "confirmed")) return { kind: "not_pending" };
    const parts = await getParticipants(tx, planId);
    const me = parts.find((p) => p.userId === userId);
    if (!me || !me.attending || me.humanStatus !== "pending") return { kind: "not_pending" };
    const mine = and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.userId, userId));
    await tx
      .update(schema.chatNotices)
      .set({ status: "acted" })
      .where(and(eq(schema.chatNotices.planId, planId), eq(schema.chatNotices.userId, userId)));

    const canReopen = plan.status === "proposed" && plan.kind === "flexible" && plan.round < MAX_ROUNDS;
    if (decision === "another_time" && canReopen) {
      await postMessage(tx, { planId, kind: "human_another_time", role: "user", fromUser: userId, taskId: me.taskId, round: plan.round, data: {}, dedupeKey: `another:${planId}:${userId}:${plan.proposal}` });
      // Drop the awarded slot and re-tally this round's bids, which still stand: the next best
      // slot wins if there is one, otherwise a new round starts, skipping every slot tried.
      const rejected = { start: plan.finalStart!.toISOString(), end: plan.finalEnd!.toISOString() };
      await tx
        .update(schema.plans)
        .set({
          status: "negotiating",
          candidates: plan.candidates.filter((c) => slotKey(c) !== slotKey(rejected)),
          tried: [...plan.tried, rejected],
          finalStart: null,
          finalEnd: null,
          roundDeadline: now,
          updatedAt: now,
        })
        .where(eq(schema.plans.id, planId));
      await tx.update(schema.planParticipants).set({ attending: false }).where(eq(schema.planParticipants.planId, planId));
      await tx
        .update(schema.planParticipants)
        .set({ taskState: "completed" })
        .where(and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.taskState, "input_required")));
      await notifyKnowers(tx, plan, parts, "reopened", userId);
      await enqueue(tx, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
      log("agents", "plan reopened", { plan: planId, round: plan.round });
      return { kind: "reopened" };
    }

    if (decision === "accept") {
      await tx.update(schema.planParticipants).set({ humanStatus: "accepted", taskState: "completed" }).where(mine);
      await postMessage(tx, { planId, kind: "human_accepted", role: "user", fromUser: userId, taskId: me.taskId, round: plan.round, data: {}, dedupeKey: `accepted:${planId}:${userId}:${plan.proposal}` });
      const accepted = parts.filter((p) => p.attending && (p.humanStatus === "accepted" || p.userId === userId));
      const organizerIn = accepted.some((p) => p.role === "organizer");
      const friendsIn = accepted.filter((p) => p.role === "invitee").length;
      if (plan.status === "proposed" && organizerIn && friendsIn >= plan.minAccepts - 1) {
        await tx.update(schema.plans).set({ status: "confirmed", updatedAt: now }).where(eq(schema.plans.id, planId));
        await enqueue(tx, { kind: "finalize", planId, dedupeKey: `finalize:${planId}` });
        log("agents", "plan confirmed", { plan: planId, round: plan.round, going: accepted.length });
        return { kind: "accepted", confirmed: true };
      }
      return { kind: "accepted", confirmed: plan.status === "confirmed" };
    }

    // Decline (or another time when no more rounds are possible).
    await tx.update(schema.planParticipants).set({ humanStatus: "declined", taskState: "rejected", attending: false }).where(mine);
    await postMessage(tx, { planId, kind: "human_declined", role: "user", fromUser: userId, taskId: me.taskId, round: plan.round, data: {}, dedupeKey: `declined:${planId}:${userId}:${plan.proposal}` });
    if (plan.status === "proposed") {
      const stillPossible = parts.filter((p) => p.role === "invitee" && p.userId !== userId && p.attending && p.humanStatus !== "declined");
      if (me.role === "organizer" || stillPossible.length < plan.minAccepts - 1) {
        await tx.update(schema.plans).set({ status: "cancelled", updatedAt: now }).where(eq(schema.plans.id, planId));
        await postMessage(tx, { planId, kind: "cancelled", role: "coordinator", round: plan.round, data: {}, dedupeKey: `cancelled:${planId}` });
        await notifyKnowers(tx, plan, parts, "cancelled", userId);
        log("agents", "plan cancelled", { plan: planId });
      } else {
        // Everyone else may already be in: confirm if so.
        const organizerIn = parts.some((p) => p.role === "organizer" && p.humanStatus === "accepted");
        const friendsIn = parts.filter((p) => p.role === "invitee" && p.userId !== userId && p.humanStatus === "accepted").length;
        if (organizerIn && friendsIn >= plan.minAccepts - 1) {
          await tx.update(schema.plans).set({ status: "confirmed", updatedAt: now }).where(eq(schema.plans.id, planId));
          await enqueue(tx, { kind: "finalize", planId, dedupeKey: `finalize:${planId}` });
        }
      }
    }
    return { kind: "declined" };
  });
}

// ---- Finalize: write the calendar event ----

export async function finalize(db: Db, deps: AgentDeps, planId: string) {
  const plan = await getPlan(db, planId);
  if (!plan || plan.status !== "confirmed" || plan.calendarEventId || !plan.finalStart || !plan.finalEnd) return;
  const parts = await getParticipants(db, planId);
  const going = parts.filter((p) => p.attending && p.humanStatus === "accepted");
  const names = await getUserNames(db, going.map((p) => p.userId));
  const brief = await planBrief(db, plan);
  const written = await deps.writeCalendarEvent(plan.organizerId, {
    summary: plan.title,
    description: [brief.event?.url ? `Tickets / RSVP: ${brief.event.url}` : null, "Planned by your Buddies."].filter(Boolean).join("\n"),
    location: brief.event?.venue ?? undefined,
    start: plan.finalStart,
    end: plan.finalEnd,
    attendeeEmails: going.filter((p) => p.role === "invitee").map((p) => names.get(p.userId)?.email).filter((e): e is string => Boolean(e)),
  });
  await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, planId);
    if (!locked || locked.calendarEventId) return;
    await tx.update(schema.plans).set({ calendarEventId: written?.id ?? "none", updatedAt: deps.now() }).where(eq(schema.plans.id, planId));
    await postMessage(tx, {
      planId,
      kind: "confirmed",
      role: "coordinator",
      round: plan.round,
      data: { slot: { start: plan.finalStart!.toISOString(), end: plan.finalEnd!.toISOString() } },
      dedupeKey: `confirmed:${planId}`,
    });
    for (const p of going) {
      await enqueue(tx, {
        kind: "surface",
        userId: p.userId,
        planId,
        payload: { kind: "confirmed", seq: plan.proposal, calendarWritten: Boolean(written) },
        dedupeKey: `surface:${planId}:${p.userId}:confirmed`,
      });
    }
  });
  log("agents", "plan finalized", { plan: planId, calendar: Boolean(written), going: going.length });
}

// ---- Expiry sweep ----

export async function expireStale(db: Db, deps: AgentDeps) {
  const now = deps.now();
  const stale = await db
    .select({ id: schema.plans.id })
    .from(schema.plans)
    .where(
      and(
        lt(schema.plans.expiresAt, now),
        or(eq(schema.plans.status, "screening"), eq(schema.plans.status, "negotiating"), eq(schema.plans.status, "proposed")),
      ),
    );
  for (const { id } of stale) {
    await db.transaction(async (tx) => {
      const plan = await lockPlan(tx, id);
      if (!plan || plan.expiresAt >= now || !["screening", "negotiating", "proposed"].includes(plan.status)) return;
      await applyExpire(tx, plan, await getParticipants(tx, id));
    });
  }
  return stale.length;
}

export function slotsEqual(a: PlanSlot, b: PlanSlot) {
  return slotKey(a) === slotKey(b);
}
