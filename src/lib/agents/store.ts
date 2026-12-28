import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { PlanSlot } from "@/lib/db/schema";
import { firstName } from "./decide";
import { UNAVAILABLE_TAG } from "@/lib/events/types";
import { PAYLOADS, type MessageKind, type PlanBrief } from "./schemas";
import type { Exec, Tx } from "./queue";
import { TIME_ZONE } from "./slots";

// Plan data access, including the viewer rule that keeps the agent network private:
//   - nobody sees another person's bid (their per-slot answers) or why they said no
//   - people are named to each other only once they're attending the awarded slot, and stop
//     being named if they decline
//   - invitees don't see a plan at all until their own agent surfaces it to them

export type Plan = typeof schema.plans.$inferSelect;
export type Participant = typeof schema.planParticipants.$inferSelect;

export async function getPlan(exec: Exec, planId: string): Promise<Plan | null> {
  const [plan] = await exec.select().from(schema.plans).where(eq(schema.plans.id, planId));
  return plan ?? null;
}

// Serializes every state change on one plan across instances.
export async function lockPlan(tx: Tx, planId: string): Promise<Plan | null> {
  const [plan] = await tx.select().from(schema.plans).where(eq(schema.plans.id, planId)).for("update");
  return plan ?? null;
}

export async function getParticipants(exec: Exec, planId: string): Promise<Participant[]> {
  return exec.select().from(schema.planParticipants).where(eq(schema.planParticipants.planId, planId));
}

export async function getUserNames(exec: Exec, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; email: string }>();
  const rows = await exec
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(inArray(schema.users.id, ids));
  return new Map(rows.map((r) => [r.id, { name: r.name, email: r.email }]));
}

// Stores an A2A-style message after checking its payload against the privacy contract.
export async function postMessage(
  exec: Exec,
  msg: {
    planId: string;
    kind: MessageKind;
    role: "agent" | "coordinator" | "user";
    fromUser?: string | null;
    toUser?: string | null;
    taskId?: string | null;
    round: number;
    data: unknown;
    dedupeKey?: string;
  },
) {
  const data = PAYLOADS[msg.kind].parse(msg.data);
  await exec
    .insert(schema.agentMessages)
    .values({
      contextId: msg.planId,
      kind: msg.kind,
      role: msg.role,
      fromUser: msg.fromUser ?? null,
      toUser: msg.toUser ?? null,
      taskId: msg.taskId ?? null,
      round: msg.round,
      parts: [{ data, mediaType: "application/json" }],
      dedupeKey: msg.dedupeKey ?? null,
    })
    .onConflictDoNothing({ target: schema.agentMessages.dedupeKey });
}

export async function addNotice(
  exec: Exec,
  notice: { userId: string; planId: string; kind: "suggestion" | "update"; text: string; proposal: number; dedupeKey: string },
) {
  const [conversation] = await exec
    .select({ count: sql<number>`jsonb_array_length(${schema.buddyConversations.messages})` })
    .from(schema.buddyConversations)
    .where(eq(schema.buddyConversations.userId, notice.userId));
  await exec
    .insert(schema.chatNotices)
    .values({ ...notice, anchor: Number(conversation?.count ?? 0) })
    .onConflictDoNothing({ target: schema.chatNotices.dedupeKey });
}

// What participants' agents learn about a plan.
export async function planBrief(exec: Exec, plan: Plan): Promise<PlanBrief> {
  let event: PlanBrief["event"] = null;
  if (plan.eventId) {
    const [e] = await exec.select().from(schema.events).where(eq(schema.events.id, plan.eventId));
    if (e) {
      event = {
        title: e.title,
        source: e.source,
        venue: e.venue,
        neighborhood: e.neighborhood,
        priceCents: e.priceCents,
        // Luma tags are whatever someone last searched for (event rows are shared), so they're
        // private text, not facts about the event; other sources' tags are their genres.
        tags: e.source === "luma" ? [] : e.tags.filter((t) => t !== UNAVAILABLE_TAG),
        url: e.url,
      };
    }
  }
  return { kind: plan.kind, title: plan.title, activity: plan.activity, durationMinutes: plan.durationMinutes, event };
}

export function formatSlot(slot: PlanSlot | { start: Date | string }, timeZone = TIME_ZONE) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(slot.start));
}

// ---- What a person sees ----

export type PlanView = {
  id: string;
  title: string;
  activity: string | null;
  kind: "event" | "flexible";
  status: "working" | "proposed" | "confirmed" | "cancelled" | "expired";
  role: "organizer" | "invitee";
  // "scout": the organizer's Buddy found the event on its daily scout; "chat": the organizer asked for it.
  origin: "chat" | "scout";
  attending: boolean;
  slot: PlanSlot | null;
  when: string | null;
  event: { title: string; url: string; source: string; venue: string | null; priceCents: number | null; coverUrl: string | null; unavailable?: boolean } | null;
  organizerName: string;
  // Other people going, by first name: only attendees who haven't declined.
  others: string[];
  myStatus: "pending" | "accepted" | "declined" | null;
  // The organizer's note to this invitee, from their Friend Card.
  why: string | null;
  // Which proposal (time) this view shows; an answer must name it.
  proposal: number;
  canRespond: boolean;
  // "Another time" is possible: a flexible plan still being proposed.
  canReopen: boolean;
};

function canSee(plan: Plan, me: Participant) {
  if (me.role === "organizer") return plan.origin === "chat" || plan.finalStart !== null;
  return me.attending || me.humanStatus !== null;
}

export function visibleOthers(participants: Participant[], viewerId: string) {
  const me = participants.find((p) => p.userId === viewerId);
  if (!me || !(me.attending || me.role === "organizer")) return [];
  return participants.filter((p) => p.userId !== viewerId && p.attending && p.humanStatus !== "declined");
}

async function toView(exec: Exec, plan: Plan, participants: Participant[], viewerId: string): Promise<PlanView | null> {
  const me = participants.find((p) => p.userId === viewerId);
  if (!me || !canSee(plan, me)) return null;
  const others = visibleOthers(participants, viewerId);
  const names = await getUserNames(exec, [plan.organizerId, ...others.map((p) => p.userId)]);
  let event: PlanView["event"] = null;
  if (plan.eventId) {
    const [e] = await exec.select().from(schema.events).where(eq(schema.events.id, plan.eventId));
    if (e) {
      event = { title: e.title, url: e.url, source: e.source, venue: e.venue, priceCents: e.priceCents, coverUrl: e.coverUrl };
      if (e.tags.includes(UNAVAILABLE_TAG)) event.unavailable = true;
    }
  }
  const slot = plan.finalStart && plan.finalEnd ? { start: plan.finalStart.toISOString(), end: plan.finalEnd.toISOString() } : null;
  const status: PlanView["status"] =
    plan.status === "screening" || plan.status === "negotiating" ? "working" : plan.status;
  return {
    id: plan.id,
    title: plan.title,
    activity: plan.activity,
    kind: plan.kind,
    status,
    role: me.role,
    origin: plan.origin,
    attending: me.attending,
    slot,
    when: slot ? formatSlot(slot) : null,
    event,
    organizerName: firstName(names.get(plan.organizerId)?.name ?? "A friend"),
    others: others.map((p) => firstName(names.get(p.userId)?.name ?? "A friend")),
    myStatus: me.humanStatus,
    why: me.role === "invitee" ? me.why : null,
    proposal: plan.proposal,
    canRespond:
      me.attending &&
      me.humanStatus === "pending" &&
      (plan.status === "proposed" || plan.status === "confirmed"),
    canReopen: me.attending && me.humanStatus === "pending" && plan.status === "proposed" && plan.kind === "flexible",
  };
}

export async function getPlanView(exec: Exec, planId: string, viewerId: string): Promise<PlanView | null> {
  const plan = await getPlan(exec, planId);
  if (!plan) return null;
  return toView(exec, plan, await getParticipants(exec, planId), viewerId);
}

export async function listMyPlans(db: Db, userId: string, limit = 20): Promise<PlanView[]> {
  const rows = await db
    .select({ plan: schema.plans })
    .from(schema.planParticipants)
    .innerJoin(schema.plans, eq(schema.plans.id, schema.planParticipants.planId))
    // The same rule as canSee, applied before the limit so hidden plans can't crowd out
    // visible ones.
    .where(
      and(
        eq(schema.planParticipants.userId, userId),
        or(
          and(eq(schema.planParticipants.role, "organizer"), or(eq(schema.plans.origin, "chat"), isNotNull(schema.plans.finalStart))),
          and(eq(schema.planParticipants.role, "invitee"), or(eq(schema.planParticipants.attending, true), isNotNull(schema.planParticipants.humanStatus))),
        ),
      ),
    )
    // Plans still waiting on this person's answer come first, so the limit never drops one:
    // after a chat reset this list is the only place an open invite still shows (the same
    // rule as canRespond in toView).
    .orderBy(
      desc(
        sql`coalesce(${schema.planParticipants.attending} and ${schema.planParticipants.humanStatus} = 'pending' and ${schema.plans.status} in ('proposed', 'confirmed'), false)`,
      ),
      desc(schema.plans.updatedAt),
    )
    .limit(limit);
  const views: PlanView[] = [];
  for (const { plan } of rows) {
    const view = await toView(db, plan, await getParticipants(db, plan.id), userId);
    if (view) views.push(view);
  }
  return views;
}

// "See how we worked this out": the Coordinator's view of the plan, filtered for the viewer.
// Shows the viewer's own agent's bids, but never anyone else's answers or declines.
export async function getThread(db: Db, planId: string, viewerId: string) {
  const plan = await getPlan(db, planId);
  if (!plan) return null;
  const participants = await getParticipants(db, planId);
  const view = await toView(db, plan, participants, viewerId);
  if (!view) return null;
  const others = new Set(visibleOthers(participants, viewerId).map((p) => p.userId));
  const messages = await db
    .select()
    .from(schema.agentMessages)
    .where(eq(schema.agentMessages.contextId, planId))
    .orderBy(asc(schema.agentMessages.createdAt));
  const names = await getUserNames(db, [plan.organizerId, ...others]);
  const nameOf = (id: string | null) => (id === viewerId ? "You" : firstName(names.get(id ?? "")?.name ?? "A friend"));
  const organizer = plan.organizerId === viewerId ? "Your" : `${nameOf(plan.organizerId)}'s`;

  const steps: { at: string; who: string; text: string }[] = [];
  const seenRounds = new Set<number>();
  for (const m of messages) {
    const data = m.parts[0]?.data as Record<string, unknown>;
    const at = m.createdAt.toISOString();
    switch (m.kind) {
      case "call_for_bids": {
        if (seenRounds.has(m.round)) break;
        seenRounds.add(m.round);
        const slots = (data.slots as PlanSlot[]) ?? [];
        steps.push({
          at,
          who: "Coordinator",
          text:
            m.round === 1
              ? `${organizer} Buddy started this and asked friends' Buddies about ${slots.length === 1 ? formatSlot(slots[0]) : `${slots.length} times`}.`
              : `Round ${m.round}: checked ${slots.length} more time${slots.length === 1 ? "" : "s"}.`,
        });
        break;
      }
      case "bid": {
        if (m.fromUser !== viewerId) break;
        const bid = data as { interested: boolean; slots: (PlanSlot & { pref: string })[] };
        const answers = bid.slots.map((s) => `${formatSlot(s)} ${s.pref.replaceAll("_", " ")}`).join(", ");
        steps.push({ at, who: "Your Buddy", text: bid.interested ? `Said you're interested: ${answers}.` : "Passed on this one for you." });
        break;
      }
      case "award":
        steps.push({ at, who: "Coordinator", text: `${formatSlot(data.slot as PlanSlot)} works for everyone here.` });
        break;
      case "human_accepted":
        if (m.fromUser === viewerId || others.has(m.fromUser ?? "")) steps.push({ at, who: nameOf(m.fromUser), text: "In!" });
        break;
      case "human_declined":
      case "human_another_time":
        if (m.fromUser === viewerId) {
          steps.push({ at, who: "You", text: m.kind === "human_declined" ? "Not this time." : "Asked for another time." });
        }
        break;
      case "confirmed":
        steps.push({
          at,
          who: "Coordinator",
          text: data.calendar ? "Locked in and added to the calendar." : "Locked in. It couldn't be added to the calendar automatically.",
        });
        break;
      case "cancelled":
        steps.push({ at, who: "Coordinator", text: "This one fell through." });
        break;
      case "expired":
        steps.push({ at, who: "Coordinator", text: "Couldn't find a time that works for everyone." });
        break;
    }
  }
  return { plan: view, steps };
}

// ---- Chat surface ----

export type NoticeView = { id: string; kind: "suggestion" | "update"; text: string; anchor: number; createdAt: string; plan: PlanView | null };

export async function listNotices(db: Db, userId: string, limit = 30): Promise<NoticeView[]> {
  const rows = await db
    .select()
    .from(schema.chatNotices)
    .where(and(eq(schema.chatNotices.userId, userId), eq(schema.chatNotices.hidden, false)))
    .orderBy(desc(schema.chatNotices.createdAt))
    .limit(limit);
  const views: NoticeView[] = [];
  for (const n of rows.reverse()) {
    views.push({
      id: n.id,
      kind: n.kind,
      text: n.text,
      anchor: n.anchor,
      createdAt: n.createdAt.toISOString(),
      plan: await getPlanView(db, n.planId, userId),
    });
  }
  return views;
}

// How a plan began and who organized it, worded for Buddy. Friends can share the user's first
// name, so this says outright whether the user is the organizer.
export function howItStarted(view: Pick<PlanView, "origin" | "role" | "organizerName">) {
  if (view.role === "organizer") {
    return view.origin === "scout"
      ? "the user is the organizer, but didn't ask for it: your daily scout found this event and their friends' Buddies agreed on a time"
      : "the user is the organizer: they asked you for it in chat";
  }
  return view.origin === "scout"
    ? `their friend ${view.organizerName} is the organizer: ${view.organizerName}'s Buddy found this event on its daily scout and invited the user`
    : `their friend ${view.organizerName} is the organizer: ${view.organizerName} asked their Buddy for it`;
}

// For the chat's per-turn context: notices Buddy hasn't told Claude about yet. Each is stamped
// with the history length it was sent at; the round's context is stored with the round, so once
// history is longer than that, Claude has it. A round that failed or was discarded never got
// stored, so the next turn includes the notice again. Plan ids and proposal numbers let Buddy
// act on them with its plan tools.
export async function noticesForContext(db: Db, userId: string, historyLength: number): Promise<string | null> {
  const rows = await db
    .update(schema.chatNotices)
    .set({ contextAnchor: historyLength })
    .where(
      and(
        eq(schema.chatNotices.userId, userId),
        eq(schema.chatNotices.hidden, false),
        or(isNull(schema.chatNotices.contextAnchor), gte(schema.chatNotices.contextAnchor, historyLength)),
      ),
    )
    .returning();
  if (!rows.length) return null;
  const lines: string[] = [];
  for (const n of rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const view = await getPlanView(db, n.planId, userId);
    let state = view ? `status=${view.status}` : "";
    if (view?.canRespond) {
      // The answer number goes only with the text that describes that proposal.
      state +=
        n.proposal === view.proposal
          ? `, awaiting their answer to proposal ${view.proposal}`
          : `; the time has changed since this note: they haven't seen proposal ${view.proposal} (${view.when}) yet, so tell them the new time and get their answer to it before calling respond_to_plan`;
    }
    const started = view ? `; ${howItStarted(view)}` : "";
    lines.push(`- plan ${n.planId} (${state}${started}): you told them "${n.text}"`);
  }
  return `Plan updates shown in the chat since their last message:\n${lines.join("\n")}`;
}

// A chat reset (Start over or a new sign-in) hides every notice shown so far, including ones
// for plans still waiting on this person's answer: nothing from before the reset is shown or
// told to Buddy again. The plans themselves stay as they are (an open invite isn't declined),
// and Buddy can still list them when asked. Hidden notices never come back: addNotice skips an
// existing dedupe key, so only genuinely new plan news shows up after the reset.
export async function hideAllNotices(exec: Exec, userId: string) {
  await exec
    .update(schema.chatNotices)
    .set({ hidden: true })
    .where(and(eq(schema.chatNotices.userId, userId), eq(schema.chatNotices.hidden, false)));
}

export async function markNoticesSeen(db: Db, userId: string) {
  await db
    .update(schema.chatNotices)
    .set({ status: "seen" })
    .where(and(eq(schema.chatNotices.userId, userId), eq(schema.chatNotices.status, "unread")));
}

export async function activePlanCount(exec: Exec, organizerId: string) {
  const [row] = await exec
    .select({ n: sql<number>`count(*)` })
    .from(schema.plans)
    .where(
      and(
        eq(schema.plans.organizerId, organizerId),
        or(eq(schema.plans.status, "screening"), eq(schema.plans.status, "negotiating"), eq(schema.plans.status, "proposed")),
      ),
    );
  return Number(row?.n ?? 0);
}
