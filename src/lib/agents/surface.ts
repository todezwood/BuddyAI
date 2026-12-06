import type { Db } from "@/lib/db";
import type { Participant, Plan } from "./store";
import { logError } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { firstName, templateNotice, type NoticeInput } from "./decide";
import type { AgentDeps } from "./deps";
import { addNotice, formatSlot, getParticipants, getPlan, getUserNames, lockPlan, planBrief, visibleOthers } from "./store";

export type SurfaceKind = NoticeInput["kind"];

// A person's own Buddy tells them about a plan in their chat. Only people attending are named,
// and the line is written from this person's own context.
// A suggestion is worth sending only while this proposal is still open to them: proposed, or
// already confirmed by others while they haven't answered yet.
function canStillAnswer(plan: Plan, me: Participant | undefined, seq: number) {
  return Boolean(me && me.attending && me.humanStatus === "pending" && plan.proposal === seq && (plan.status === "proposed" || plan.status === "confirmed"));
}

export async function surface(db: Db, deps: AgentDeps, planId: string, userId: string, kind: SurfaceKind, opts: { seq: number; calendarWritten?: boolean }) {
  const plan = await getPlan(db, planId);
  if (!plan) return;
  const parts = await getParticipants(db, planId);
  const me = parts.find((p) => p.userId === userId);
  if (!me) return;
  if (kind === "suggestion" && !canStillAnswer(plan, me, opts.seq)) return;

  const others = visibleOthers(parts, userId);
  const names = await getUserNames(db, [plan.organizerId, userId, ...others.map((p) => p.userId)]);
  const input: NoticeInput = {
    userName: firstName(names.get(userId)?.name ?? ""),
    profile: await getFullProfile(db, userId),
    kind,
    plan: await planBrief(db, plan),
    when: plan.finalStart ? formatSlot({ start: plan.finalStart }) : null,
    others: others.map((p) => firstName(names.get(p.userId)?.name ?? "")).filter(Boolean),
    isOrganizer: me.role === "organizer",
    organizerName: firstName(names.get(plan.organizerId)?.name ?? "A friend"),
    // Whether their calendar was actually read for this plan, not just whether it's connected:
    // a revoked grant must not quietly turn into "works for you".
    calendarChecked: kind === "confirmed" ? (opts.calendarWritten ?? false) : me.calendarChecked !== false,
  };

  let text: string;
  try {
    text = (await deps.decider.writeNotice(input)).replace(/\s+/g, " ").trim().slice(0, 400);
    if (!text) text = templateNotice(input);
  } catch (error) {
    logError("agents", "notice wording failed", error, { plan: planId, user: userId });
    text = templateNotice(input);
  }
  await db.transaction(async (tx) => {
    // The wording call took a while: if the suggestion went stale meanwhile (someone declined,
    // the time changed), drop it rather than show an invite that can't be answered.
    if (kind === "suggestion") {
      const now = await lockPlan(tx, planId);
      if (!now || !canStillAnswer(now, (await getParticipants(tx, planId)).find((p) => p.userId === userId), opts.seq)) return;
    }
    await addNotice(tx, {
      userId,
      planId,
      kind: kind === "suggestion" ? "suggestion" : "update",
      text,
      dedupeKey: `notice:${planId}:${userId}:${kind}:${opts.seq}`,
    });
  });
}
