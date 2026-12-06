import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { SlotPref } from "@/lib/db/schema";
import { getFriendCards } from "@/lib/friends/store";
import { log, logError } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { checkAvailability } from "./calendar";
import { firstName } from "./decide";
import type { AgentDeps } from "./deps";
import { enqueue } from "./queue";
import { BidPayload } from "./schemas";
import { formatSlot, getParticipants, getPlan, getUserNames, lockPlan, planBrief, postMessage } from "./store";

// A participant's own agent answering the Coordinator's call for bids. It reads only its own
// person's Full Profile and calendar, plus the organizer's public Friend Card, and answers with
// the BidPayload contract: interested yes/no, an enum reason, and a preference per slot.
export async function bid(db: Db, deps: AgentDeps, planId: string, userId: string, round: number) {
  const plan = await getPlan(db, planId);
  if (!plan || plan.round !== round || (plan.status !== "screening" && plan.status !== "negotiating")) return;
  const me = (await getParticipants(db, planId)).find((p) => p.userId === userId && p.role === "invitee");
  if (!me || me.bidRound === round || me.taskState === "failed" || me.humanStatus === "declined") return;

  // Only while this bid is still open: a run whose lease ran out may find the person already
  // marked failed (or their bid in), and must not bring them back.
  const started = await db
    .update(schema.planParticipants)
    .set({ taskState: "working" })
    .where(
      and(
        eq(schema.planParticipants.planId, planId),
        eq(schema.planParticipants.userId, userId),
        inArray(schema.planParticipants.taskState, ["submitted", "working"]),
        or(isNull(schema.planParticipants.bidRound), ne(schema.planParticipants.bidRound, round)),
      ),
    )
    .returning({ userId: schema.planParticipants.userId });
  if (!started.length) return;

  const availability = await checkAvailability(deps.calendar, userId, plan.candidates);
  let interested = me.interested ?? true;
  let declineReason: "not_interested" | "unavailable" | "other" | null = null;
  const prefs = new Map<number, SlotPref>();

  if (round === 1) {
    // The organizer must still be a friend; their card is all this agent learns about them.
    const organizer = (await getFriendCards(db, userId)).find((f) => f.userId === plan.organizerId);
    if (!organizer) {
      interested = false;
      declineReason = "other";
    } else {
      const user = (await getUserNames(db, [userId])).get(userId);
      const screen = await deps.decider.screen({
        userName: firstName(user?.name ?? ""),
        profile: await getFullProfile(db, userId),
        plan: await planBrief(db, plan),
        organizerName: firstName(organizer.name),
        organizerCard: organizer.card,
        slots: availability.slots.map((s, i) => ({ slotId: String(i), when: formatSlot(s), verdict: s.verdict })),
        calendarNotes: availability.notes,
      });
      interested = screen.interested;
      declineReason = interested ? null : (screen.declineReason ?? "not_interested");
      // Only the exact ids offered ("0", "1", ...); anything else counts as unlabeled.
      for (const s of screen.slots) {
        if (!/^(0|[1-9]\d*)$/.test(s.slotId)) continue;
        const i = Number(s.slotId);
        if (i < availability.slots.length) prefs.set(i, s.pref);
      }
      const unlabeled = availability.slots.filter((s, i) => s.verdict !== "busy" && s.verdict !== "away" && !prefs.has(i)).length;
      if (interested && unlabeled) logError("agents", "screen left slots unlabeled", null, { plan: planId, user: userId, unlabeled });
    }
  }

  // Busy or away always means no, whatever the model said. A free slot the model skipped is
  // only_if_needed, never a made-up "ok"; so is a slot whose calendar couldn't be read, so it
  // never ranks like one that was checked. Later rounds don't ask the model again: interest is
  // already known, and the calendar decides.
  const RANK: SlotPref[] = ["no", "only_if_needed", "ok", "great"];
  const slots = availability.slots.map((s, i) => {
    let pref: SlotPref = s.verdict === "busy" || s.verdict === "away" ? "no" : (prefs.get(i) ?? (round === 1 ? "only_if_needed" : "ok"));
    if (s.verdict === "unknown" && RANK.indexOf(pref) > RANK.indexOf("only_if_needed")) pref = "only_if_needed";
    return { start: s.start, end: s.end, pref };
  });
  // A "no thanks" shares nothing about the person's calendar.
  const payload = BidPayload.parse({ round, interested, declineReason, slots: interested ? slots : [] });

  await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, planId);
    if (!locked || locked.round !== round || (locked.status !== "screening" && locked.status !== "negotiating")) return;
    // Re-read under the lock: a second run of this bid (after a reclaim) must not overwrite
    // the first one's answer, and someone who dropped out stays out.
    const now = (await getParticipants(tx, planId)).find((p) => p.userId === userId);
    if (!now || now.bidRound === round || now.taskState === "failed" || now.humanStatus === "declined") return;
    await tx
      .update(schema.planParticipants)
      .set({
        interested: payload.interested,
        declineReason: payload.declineReason,
        bid: payload.slots,
        bidRound: round,
        calendarChecked: availability.connected,
        taskState: payload.interested ? "completed" : "rejected",
      })
      .where(and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.userId, userId)));
    await postMessage(tx, {
      planId,
      kind: "bid",
      role: "agent",
      fromUser: userId,
      taskId: me.taskId,
      round,
      data: payload,
      dedupeKey: `bid:${planId}:${userId}:${round}`,
    });
    await enqueue(tx, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
  });
  log("agents", "bid", {
    plan: planId,
    user: userId,
    round,
    interested: payload.interested,
    calendar: availability.connected,
    yes: payload.slots.filter((s) => s.pref !== "no").length,
  });
}

// When a bid can't be made at all (repeated failures), the person drops out of this plan, but
// only if that round is still open and their bid for it never landed.
export async function bidFailed(db: Db, planId: string, userId: string, round: number) {
  await db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    if (!plan || plan.round !== round || (plan.status !== "screening" && plan.status !== "negotiating")) return;
    const updated = await tx
      .update(schema.planParticipants)
      .set({ taskState: "failed" })
      .where(
        and(
          eq(schema.planParticipants.planId, planId),
          eq(schema.planParticipants.userId, userId),
          inArray(schema.planParticipants.taskState, ["submitted", "working"]),
        ),
      )
      .returning({ userId: schema.planParticipants.userId });
    if (updated.length) await enqueue(tx, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
  });
}
