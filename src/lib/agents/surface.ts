import { eq } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { logError } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { firstName, templateNotice, type NoticeInput } from "./decide";
import type { AgentDeps } from "./deps";
import { addNotice, formatSlot, getParticipants, getPlan, getUserNames, planBrief, visibleOthers } from "./store";

export type SurfaceKind = NoticeInput["kind"];

// A person's own Buddy tells them about a plan in their chat. Only people attending are named,
// and the line is written from this person's own context.
export async function surface(db: Db, deps: AgentDeps, planId: string, userId: string, kind: SurfaceKind, opts: { round: number; calendarWritten?: boolean }) {
  const plan = await getPlan(db, planId);
  if (!plan) return;
  const parts = await getParticipants(db, planId);
  const me = parts.find((p) => p.userId === userId);
  if (!me) return;
  // A suggestion is only worth sending while it's still open to them.
  if (kind === "suggestion" && !(plan.status === "proposed" && me.attending && me.humanStatus === "pending")) return;

  const others = visibleOthers(parts, userId);
  const names = await getUserNames(db, [plan.organizerId, userId, ...others.map((p) => p.userId)]);
  const [user] = await db.select({ token: schema.users.googleRefreshToken }).from(schema.users).where(eq(schema.users.id, userId));
  const input: NoticeInput = {
    userName: firstName(names.get(userId)?.name ?? ""),
    profile: await getFullProfile(db, userId),
    kind,
    plan: await planBrief(db, plan),
    when: plan.finalStart ? formatSlot({ start: plan.finalStart }) : null,
    others: others.map((p) => firstName(names.get(p.userId)?.name ?? "")).filter(Boolean),
    isOrganizer: me.role === "organizer",
    organizerName: firstName(names.get(plan.organizerId)?.name ?? "A friend"),
    calendarChecked: kind === "confirmed" ? (opts.calendarWritten ?? false) : Boolean(user?.token),
  };

  let text: string;
  try {
    text = (await deps.decider.writeNotice(input)).replace(/\s+/g, " ").trim().slice(0, 400);
    if (!text) text = templateNotice(input);
  } catch (error) {
    logError("agents", "notice wording failed", error, { plan: planId, user: userId });
    text = templateNotice(input);
  }
  await addNotice(db, {
    userId,
    planId,
    kind: kind === "suggestion" ? "suggestion" : "update",
    text,
    dedupeKey: `notice:${planId}:${userId}:${kind}:${opts.round}`,
  });
}
