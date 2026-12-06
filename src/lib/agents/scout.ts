import { and, eq, gte, isNotNull } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { getFriendCards } from "@/lib/friends/store";
import { log } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { startPlan } from "./coordinator";
import type { AgentDeps } from "./deps";
import { enqueue } from "./queue";
import { activePlanCount } from "./store";
import { localDayKey, zonedTime } from "./slots";

// The daily scout: a person's own agent looks through events from their own connected sources,
// picks the one strong fit (if any) that friends would enjoy too, and quietly starts a plan.
// Nobody hears about it unless the friends' agents agree on a time.
export async function scout(db: Db, deps: AgentDeps, userId: string) {
  const now = deps.now();
  const today = zonedTime(localDayKey(now), 0);
  const [recent] = await db
    .select({ id: schema.plans.id })
    .from(schema.plans)
    .where(and(eq(schema.plans.organizerId, userId), eq(schema.plans.origin, "scout"), gte(schema.plans.createdAt, today)));
  if (recent || (await activePlanCount(db, userId)) >= 2) return;

  const friends = await getFriendCards(db, userId);
  if (!friends.length) return;
  const events = await deps.findScoutEvents(userId);
  if (!events.length) return;

  const eventId = await deps.decider.pickScoutEvent({
    profile: await getFullProfile(db, userId),
    events,
    friendCards: friends.map((f) => f.card),
  });
  if (!eventId || !events.some((e) => e.id === eventId)) {
    log("agents", "scout found nothing", { user: userId, considered: events.length });
    return;
  }
  const result = await startPlan(db, deps, { organizerId: userId, origin: "scout", eventRef: eventId });
  log("agents", "scout", { user: userId, considered: events.length, result: result.kind });
}

// Everyone onboarded with at least one friend gets one scout task per day.
export async function scheduleScouts(db: Db, deps: AgentDeps) {
  const users = await db
    .select({ id: schema.friendCards.userId })
    .from(schema.friendCards)
    .where(isNotNull(schema.friendCards.approvedAt));
  const day = localDayKey(deps.now());
  let queued = 0;
  for (const { id } of users) {
    const dedupeKey = `scout:${id}:${day}`;
    // Once a day, whatever happened to today's run.
    const [done] = await db.select({ id: schema.agentTasks.id }).from(schema.agentTasks).where(eq(schema.agentTasks.dedupeKey, dedupeKey));
    if (done) continue;
    await enqueue(db, { kind: "scout", userId: id, dedupeKey });
    queued++;
  }
  return queued;
}
