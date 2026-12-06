import { and, eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { SlotPref } from "@/lib/db/schema";
import { getFriendCards } from "@/lib/friends/store";
import { log } from "@/lib/log";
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

  await db
    .update(schema.planParticipants)
    .set({ taskState: "working" })
    .where(and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.userId, userId)));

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
      for (const s of screen.slots) {
        const i = Number(s.slotId);
        if (Number.isInteger(i)) prefs.set(i, s.pref);
      }
    }
  }

  // Busy or away always means no, whatever the model said.
  const slots = availability.slots.map((s, i) => ({
    start: s.start,
    end: s.end,
    pref: s.verdict === "busy" || s.verdict === "away" ? ("no" as const) : (prefs.get(i) ?? "ok"),
  }));
  // A "no thanks" shares nothing about the person's calendar.
  const payload = BidPayload.parse({ round, interested, declineReason, slots: interested ? slots : [] });

  await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, planId);
    if (!locked || locked.round !== round || (locked.status !== "screening" && locked.status !== "negotiating")) return;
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

// When a bid can't be made at all (repeated failures), the person simply drops out of this plan.
export async function bidFailed(db: Db, planId: string, userId: string) {
  await db
    .update(schema.planParticipants)
    .set({ taskState: "failed" })
    .where(and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.userId, userId)));
  await enqueue(db, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
}
