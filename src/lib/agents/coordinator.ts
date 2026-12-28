import { and, eq, gt, inArray, like, lt, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { JAMBASE_CREDIT } from "@/lib/events/links";
import { UNAVAILABLE_TAG } from "@/lib/events/types";
import type { PlanSlot } from "@/lib/db/schema";
import { getFriendCards } from "@/lib/friends/store";
import { log, logError } from "@/lib/log";
import { getFullProfile } from "@/lib/profile/store";
import { checkAvailability } from "./calendar";
import { firstName } from "./decide";
import type { AgentDeps } from "./deps";
import { enqueue, type Tx } from "./queue";
import {
  activePlanCount,
  getParticipants,
  getPlan,
  getPlanView,
  getUserNames,
  lockPlan,
  planBrief,
  postMessage,
  visibleOthers,
  type Participant,
  type Plan,
  type PlanView,
} from "./store";
import { award, generateCandidates, MAX_ROUNDS, nextRound, scoreSlots, slotKey, type ScoredSlot } from "./slots";

// The Coordinator: plain code that mediates every plan. It runs a contract-net round with each
// participant's own agent (call for bids on candidate slots → collect bids → award a slot),
// owns the plan's state machine, and is the only thing that ever sees everyone's bids.

const ROUND_TIMEOUT_MS = 10 * 60 * 1000;
const PROPOSAL_TTL_MS = 48 * 60 * 60 * 1000;
export const LEAD_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_PLANS = 3;
// Also the most friends a plan card can hold (the chat tool and the card's Send), so a named
// friend is never dropped silently.
export const MAX_INVITES = 6;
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
  // Friends the organizer confirmed on a draft card, by user id (names aren't unique). Treated
  // like named friends. Takes the place of friendNames.
  friendIds?: string[] | null;
  // Run every check and pick friends, but write nothing and ask nobody: the result is "ready"
  // with who would be asked, for the user to confirm on a draft card.
  check?: boolean;
  // Sending this pending draft: the plan starts only if the draft is still pending, unexpired
  // and from the current chat generation, and the draft is marked sent in the same transaction,
  // so two confirmations at once can't start two plans.
  draftId?: string | null;
  // The organizer explicitly asked to invite the named friends anyway: an earlier no to this
  // event doesn't hold them back. Someone already in a live or confirmed plan for it is never
  // invited twice.
  askAgain?: boolean;
  // The organizer explicitly said to go ahead even though their own calendar shows them busy or
  // away: their calendar doesn't rule out any time. Friends' calendars still do.
  ignoreOrganizerCalendar?: boolean;
};

// A plan for the same event that already includes a friend in scope, as the organizer sees it.
export type ExistingPlan = {
  planId: string;
  title: string;
  status: PlanView["status"];
  when: string | null;
  organizer: string;
  friendsGoing: string[];
  waitingOnUser: boolean;
  proposal: number;
};

// A name Buddy passed that matched a friend only loosely (a typo or a short form).
export type NameMatch = { asked: string; name: string; userId?: string };

// Why no friend could be invited when the organizer's agent was choosing.
export type NobodyReason = "asked_before" | "cards_rule_out" | "agent_passed";

export type StartPlanResult =
  // inviting names only the friends the organizer asked for by name. When the organizer's agent
  // picked from cards it's null: naming them would later reveal who said no.
  // skipped: named friends already asked about this event (the user can ask again). Never says
  // how they answered: a decline is private.
  // alreadyPlanned: plans for this event that already include friends left out of this one.
  // alsoWorking: the organizer's Buddy is also working on one they can't see yet (no names).
  | {
      kind: "started";
      planId: string;
      // Exactly who was asked, after anyone already in a live plan for the event was left out.
      inviteeIds: string[];
      inviting: string[] | null;
      times: number;
      skipped: string[];
      alreadyPlanned: ExistingPlan[];
      alsoWorking: boolean;
      matched: NameMatch[];
    }
  | { kind: "needs_friends" }
  // known: the organizer's friends' names, so Buddy can retry with the right spelling.
  | { kind: "unknown_friends"; names: string[]; known: string[] }
  // A name that fits more than one friend (two Sams): options are their full names.
  | { kind: "ambiguous_friends"; names: string[]; options: string[] }
  // reasons: every reason friends were left out. names: only named friends already asked.
  | { kind: "nobody_fits"; reasons: NobodyReason[]; names: string[] }
  | { kind: "event_not_found" }
  | { kind: "event_passed" }
  | { kind: "organizer_unavailable"; reason: "busy" | "away" }
  // busy: the organizer's calendar rules out every time; window: no time fits the window and
  // the nights they like, whatever their calendar says.
  | { kind: "no_times"; reason: "busy" | "window" }
  | { kind: "too_many_active" }
  // check only: who would be asked (full names). named: the organizer chose them.
  // skipped: named friends already asked about this event, left off (the user can ask again).
  // alreadyPlanned/alsoWorking: as for "started", friends left out because they're already in a
  // plan for this event.
  | {
      kind: "ready";
      invitees: { userId: string; name: string }[];
      named: boolean;
      matched: NameMatch[];
      skipped: string[];
      alreadyPlanned: ExistingPlan[];
      alsoWorking: boolean;
    }
  // The draft being sent was already sent, cancelled, replaced, expired or from an old chat.
  | { kind: "draft_gone" }
  // Everyone who could be asked is already in a plan for this event with the organizer.
  // plans: those the organizer can see. working: the organizer's own Buddy is also still
  // working on one they can't see yet (a daily-scout plan), so it's described without names.
  // askedBefore: named friends already asked about this event (the user can ask again).
  | { kind: "already_planned"; plans: ExistingPlan[]; working: boolean; askedBefore: string[]; matched: NameMatch[] };

const UNIX_MS = (d: Date) => d.getTime();

// When a proposal's answers are due: 48h out, but never later than the plan's own horizon or
// 2h before the slot.
function proposalExpiry(plan: Plan, slotStart: Date, now: Date) {
  const horizon = plan.windowEnd ? UNIX_MS(plan.windowEnd) : Infinity;
  return new Date(Math.min(horizon, UNIX_MS(now) + PROPOSAL_TTL_MS, UNIX_MS(slotStart) - LEAD_MS));
}

function matchesWord(text: string, needle: string) {
  const a = text.toLowerCase();
  const b = needle.toLowerCase().trim();
  return b.length > 2 && (a.includes(b) || b.includes(a));
}

// Case, spacing and accents never matter.
function normalName(name: string) {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

// Edits (insert, delete, substitute, swap two neighbours) to turn a into b.
export function editDistance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// How far off a name may be and still count as a typo, first letter kept: none for 3 letters
// or fewer ("Sam" is never "Pam"), one for up to 5 ("Jamar" → "Jarmar"), two beyond.
function typoBudget(name: string) {
  const letters = name.replace(/\s/g, "").length;
  return letters <= 3 ? 0 : letters <= 5 ? 1 : 2;
}

// Friends a name refers to, in tiers; the first tier with any match wins:
//   1. the exact full name   2. the exact first name   3. a close spelling of either (a typo)
//   4. the start of a first name, 3+ letters ("Sam" → "Samantha")
// loose is true for tiers 3 and 4, so Buddy tells the user which friend it took them to mean.
// More than one friend in the winning tier is ambiguous and goes back to the user.
export function matchFriend<F extends { name: string }>(friends: F[], raw: string): { friends: F[]; loose: boolean } {
  const name = normalName(raw);
  if (!name) return { friends: [], loose: false };
  const full = (f: F) => normalName(f.name);
  const first = (f: F) => normalName(firstName(f.name));
  const exact = friends.filter((f) => full(f) === name);
  if (exact.length) return { friends: exact, loose: false };
  const byFirst = friends.filter((f) => first(f) === name);
  if (byFirst.length) return { friends: byFirst, loose: false };
  const budget = typoBudget(name);
  // A typo keeps the first letter: "Gordon" is someone else, not Jordan.
  const close = budget
    ? friends.filter((f) => first(f).codePointAt(0) === name.codePointAt(0) && Math.min(editDistance(name, full(f)), editDistance(name, first(f))) <= budget)
    : [];
  if (close.length) return { friends: close, loose: true };
  const prefix = name.length >= 3 && !name.includes(" ") ? friends.filter((f) => first(f).startsWith(name)) : [];
  return { friends: prefix, loose: prefix.length > 0 };
}

// The most friends offered when one name fits several: past that, Buddy asks for the full name.
export const MAX_OPTIONS = 5;

// Names Buddy passed, resolved against the organizer's friends in code (never by a model).
//   ids: one friend per name that fits exactly one, in order, without repeats
//   matched: names that fit only loosely (a typo or short form), so the user is told who
//   ambiguous: names that fit more than one friend, with up to MAX_OPTIONS of them
//   unknown: names that fit nobody, or more friends than MAX_OPTIONS
export function resolveFriendNames<F extends { userId: string; name: string }>(friends: F[], names: string[]) {
  const ids: string[] = [];
  const matched: NameMatch[] = [];
  const ambiguous: { asked: string; options: { userId: string; name: string }[] }[] = [];
  const unknown: string[] = [];
  for (const raw of names) {
    const asked = raw.trim();
    const match = matchFriend(friends, asked);
    if (match.friends.length === 1) {
      const [friend] = match.friends;
      if (!ids.includes(friend.userId)) ids.push(friend.userId);
      if (match.loose) matched.push({ asked, name: friend.name, userId: friend.userId });
    } else if (match.friends.length > 1 && match.friends.length <= MAX_OPTIONS) {
      ambiguous.push({ asked, options: match.friends.map((f) => ({ userId: f.userId, name: f.name })) });
    } else if (match.friends.length > 1) {
      ambiguous.push({ asked, options: [] });
    } else unknown.push(asked);
  }
  return { ids, matched, ambiguous, unknown };
}

// A draft can be sent while it's pending, unexpired, and from the chat as it is now: Start over
// moves the chat to a new generation, so a draft written by a reply still running from before
// can't be sent. Compared with the live conversation row, never the draft's own copy.
async function draftSendable(tx: Tx, draftId: string, organizerId: string, now: Date) {
  const [row] = await tx
    .select({ id: schema.planDrafts.id })
    .from(schema.planDrafts)
    .where(
      and(
        eq(schema.planDrafts.id, draftId),
        eq(schema.planDrafts.organizerId, organizerId),
        eq(schema.planDrafts.status, "pending"),
        gt(schema.planDrafts.expiresAt, now),
        sql`${schema.planDrafts.generation} = coalesce((select ${schema.buddyConversations.generation} from ${schema.buddyConversations} where ${schema.buddyConversations.userId} = ${organizerId}), 0)`,
      ),
    )
    .for("update");
  return Boolean(row);
}

// The organizer's possible times: every slot in the window on nights they like, minus the ones
// their calendar rules out, unless they said to go ahead anyway. total is the count before the
// calendar, so "no times" can say whether the calendar or the window was the problem.
async function organizerFreeSlots(
  db: Db,
  deps: AgentDeps,
  plan: Pick<Plan, "organizerId" | "windowStart" | "windowEnd" | "startHour" | "durationMinutes" | "organizerCalendarIgnored">,
) {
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
  const kept = plan.organizerCalendarIgnored ? availability.slots : availability.slots.filter((s) => s.verdict === "free" || s.verdict === "unknown");
  return { slots: kept.map(({ start, end }) => ({ start, end })), total: all.length, connected: availability.connected };
}

const LIVE = ["screening", "negotiating", "proposed", "confirmed"];

function existingPlan(view: PlanView): ExistingPlan {
  return {
    planId: view.id,
    title: view.title,
    status: view.status,
    when: view.when,
    organizer: view.role === "organizer" ? "the user" : view.organizerName,
    friendsGoing: [...view.others].sort(),
    waitingOnUser: view.canRespond,
    proposal: view.proposal,
  };
}

// Plans for this event that the organizer is part of, and which friends each one holds back.
//   inPlan:  friends already in one of them (never invited twice), mapped to those plans. Plans
//            the organizer started count whether or not they can see them yet (their own Buddy
//            is working on it). A friend's plan counts only once the organizer can see it, and
//            only for the people it shows them, so an invite they haven't been shown stays hidden.
//   askedSeen:   everyone asked in a finished plan the organizer started and could see. Reported
//                only as "already asked": how they answered stays private.
//   askedHidden: everyone asked in a finished daily-scout plan the organizer never saw.
async function plansForEvent(db: Db, organizerId: string, eventId: string) {
  const mine = await db
    .select({ plan: schema.plans, role: schema.planParticipants.role, humanStatus: schema.planParticipants.humanStatus })
    .from(schema.planParticipants)
    .innerJoin(schema.plans, eq(schema.plans.id, schema.planParticipants.planId))
    .where(and(eq(schema.plans.eventId, eventId), eq(schema.planParticipants.userId, organizerId)));
  const inPlan = new Map<string, Set<string>>();
  const askedSeen = new Set<string>();
  const askedHidden = new Set<string>();
  const views = new Map<string, PlanView | null>();
  const hold = (userId: string, planId: string) => inPlan.set(userId, (inPlan.get(userId) ?? new Set()).add(planId));
  for (const { plan, role, humanStatus } of mine) {
    const live = LIVE.includes(plan.status);
    const parts = await getParticipants(db, plan.id);
    if (role === "organizer") {
      for (const r of parts) {
        if (r.userId === organizerId) continue;
        // Everyone invited to a plan that's still going counts as in it, whatever they or their
        // agent answered: telling them apart would reveal who passed before anything is decided.
        if (live) hold(r.userId, plan.id);
        // Once it's over, everyone it asked counts as asked, however they answered (or didn't):
        // a no and a timeout must look the same. A daily-scout plan the organizer never saw
        // holds them back only from the agent's own picks (the friend never heard of it either,
        // so asking them by name is a first ask).
        else if (plan.origin === "chat" || plan.finalStart !== null) askedSeen.add(r.userId);
        else askedHidden.add(r.userId);
      }
      if (live) views.set(plan.id, await getPlanView(db, plan.id, organizerId));
    } else if (live && humanStatus !== "declined") {
      const view = await getPlanView(db, plan.id, organizerId);
      if (!view) continue;
      views.set(plan.id, view);
      hold(plan.organizerId, plan.id);
      for (const other of visibleOthers(parts, organizerId)) hold(other.userId, plan.id);
    }
  }
  // The plans holding back these friends: the ones the organizer can see, and whether their own
  // Buddy is working on one they can't see yet.
  const describe = (friendIds: string[]) => {
    const ids = new Set(friendIds.flatMap((id) => [...(inPlan.get(id) ?? [])]));
    const shown = [...ids].map((id) => views.get(id)).filter((v): v is PlanView => Boolean(v));
    return { plans: shown.map(existingPlan), working: shown.length < ids.size };
  };
  return { inPlan, askedSeen, askedHidden, describe };
}

export async function startPlan(db: Db, deps: AgentDeps, input: StartPlanInput): Promise<StartPlanResult> {
  const now = deps.now();
  const friends = await getFriendCards(db, input.organizerId);
  if (!friends.length) return { kind: "needs_friends" };

  // Who the organizer named, resolved in code: never left to a model.
  let namedIds: string[] | null = null;
  let matched: NameMatch[] = [];
  if (input.friendIds?.length) {
    const ids = new Set(friends.map((f) => f.userId));
    if (input.friendIds.some((id) => !ids.has(id))) return { kind: "unknown_friends", names: [], known: [...new Set(friends.map((f) => f.name))] };
    namedIds = [...new Set(input.friendIds)];
  } else if (input.friendNames?.length) {
    const resolved = resolveFriendNames(friends, input.friendNames);
    if (resolved.unknown.length) return { kind: "unknown_friends", names: resolved.unknown, known: [...new Set(friends.map((f) => f.name))] };
    if (resolved.ambiguous.length) {
      return { kind: "ambiguous_friends", names: resolved.ambiguous.map((a) => a.asked), options: [...new Set(resolved.ambiguous.flatMap((a) => a.options.map((o) => o.name)))] };
    }
    namedIds = resolved.ids;
    matched = resolved.matched;
  }
  const ignoreCalendar = Boolean(input.ignoreOrganizerCalendar);

  // The plan's shape: a fixed-time event, or a flexible activity over a window.
  let event: typeof schema.events.$inferSelect | undefined;
  if (input.eventRef) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(input.eventRef);
    [event] = await db
      .select()
      .from(schema.events)
      .where(isUuid ? eq(schema.events.id, input.eventRef) : eq(schema.events.externalId, input.eventRef));
    // Cancelled or taken down since it was found: nothing to invite anyone to.
    if (!event || event.tags.includes(UNAVAILABLE_TAG)) return { kind: "event_not_found" };
    if (event.startAt.getTime() <= now.getTime() + LEAD_MS) return { kind: "event_passed" };
  }
  // A missing or nonsense event length (end at or before start) falls back to two hours.
  const eventMinutes = event?.endAt ? Math.round((event.endAt.getTime() - event.startAt.getTime()) / 60_000) : 0;
  const durationMinutes = Math.max(30, input.durationMinutes ?? (eventMinutes >= 30 ? eventMinutes : 120));
  const shape = {
    organizerId: input.organizerId,
    windowStart: input.windowStart ?? now,
    windowEnd: input.windowEnd ?? new Date(now.getTime() + DEFAULT_WINDOW_DAYS * 24 * 3600_000),
    startHour: input.startHour ?? 19,
    durationMinutes,
    organizerCalendarIgnored: ignoreCalendar,
  };

  // Who could possibly come. Never invite someone twice to an event: not while they're part of
  // a live or confirmed plan for it with the organizer, and not after they (or their agent) said
  // no, unless the organizer explicitly asks again. Someone whose earlier plan just ran out of
  // time can be asked again. Checked before the calendar, so an existing plan is reported even
  // when the organizer is busy then.
  const askAgain = Boolean(input.askAgain && namedIds);
  const existing = event ? await plansForEvent(db, input.organizerId, event.id) : null;
  const inPlan = (id: string) => Boolean(existing?.inPlan.has(id));
  const saidNo = (id: string) =>
    !askAgain && Boolean(existing && (existing.askedSeen.has(id) || (!namedIds && existing.askedHidden.has(id))));
  const nameOf = (id: string) => firstName(friends.find((f) => f.userId === id)!.name);
  const scope = namedIds ?? friends.map((f) => f.userId);
  const heldInPlan = scope.filter(inPlan);
  const heldSaidNo = scope.filter((id) => !inPlan(id) && saidNo(id));
  // Only named friends are ever named back: for friends the agent would have picked, saying who
  // was held back would tell the organizer who said no.
  const askedBefore = namedIds ? heldSaidNo.map(nameOf) : [];

  const title = event?.title ?? input.activity?.trim() ?? "Hang out";
  // Luma tags are someone's search words, not the event's (see planBrief).
  const topics = [title, input.activity ?? "", ...(event && event.source !== "luma" ? event.tags : [])].filter(Boolean);
  const free = scope.filter((id) => !inPlan(id) && !saidNo(id));
  // Named friends are the organizer's call: no card check. Otherwise never someone whose card rules it out.
  const ruledOut = namedIds ? [] : free.filter((id) => friends.find((f) => f.userId === id)!.card.notInto.some((no) => topics.some((t) => matchesWord(t, no))));
  const eligible = friends.filter((f) => free.includes(f.userId) && !ruledOut.includes(f.userId));
  if (!eligible.length) {
    if (heldInPlan.length) return { kind: "already_planned", ...existing!.describe(heldInPlan), askedBefore, matched };
    const reasons: NobodyReason[] = [];
    if (heldSaidNo.length) reasons.push("asked_before");
    if (ruledOut.length) reasons.push("cards_rule_out");
    return { kind: "nobody_fits", reasons, names: askedBefore };
  }
  // After the checks above, so when everyone asked for is already in a plan, that plan is
  // reported even at the cap. If some could still be asked, the cap wins: nothing new starts.
  if ((await activePlanCount(db, input.organizerId)) >= MAX_ACTIVE_PLANS) return { kind: "too_many_active" };

  let candidates: PlanSlot[];
  let organizerCalendar: boolean;
  if (event) {
    const slot = { start: event.startAt.toISOString(), end: new Date(event.startAt.getTime() + durationMinutes * 60_000).toISOString() };
    const mine = await checkAvailability(deps.calendar, input.organizerId, [slot]);
    const verdict = mine.slots[0].verdict;
    if (!ignoreCalendar && (verdict === "busy" || verdict === "away")) return { kind: "organizer_unavailable", reason: verdict };
    candidates = [slot];
    organizerCalendar = mine.connected;
  } else {
    const free = await organizerFreeSlots(db, deps, shape);
    candidates = nextRound(free.slots, []);
    organizerCalendar = free.connected;
    if (!candidates.length) return { kind: "no_times", reason: free.total && !ignoreCalendar ? "busy" : "window" };
  }

  const brief = await planBrief(db, {
    kind: event ? "event" : "flexible",
    title,
    activity: input.activity ?? null,
    durationMinutes,
    eventId: event?.id ?? null,
  } as Plan);

  const organizerName = (await getUserNames(db, [input.organizerId])).get(input.organizerId)?.name ?? "A friend";
  // Short ids the model can copy reliably, mapped back to user ids in code.
  const shortIds = new Map(eligible.map((f, i) => [`f${i}`, f.userId]));
  // Named friends are invited as named; only when the organizer's agent is choosing does a
  // model pick, from the cards.
  const pick = namedIds
    ? { invite: [...shortIds.keys()].map((friendId) => ({ friendId })) }
    : await deps.decider.pickFriends({
        plan: brief,
        organizerName: firstName(organizerName),
        friends: eligible.map((f, i) => ({ id: `f${i}`, name: firstName(f.name), card: f.card })),
      });
  const picked = [...new Set(pick.invite.filter((i) => shortIds.has(i.friendId)).map((i) => shortIds.get(i.friendId)!))].slice(0, MAX_INVITES);
  if (!picked.length) {
    if (heldInPlan.length) return { kind: "already_planned", ...existing!.describe(heldInPlan), askedBefore, matched };
    const reasons: NobodyReason[] = [];
    if (heldSaidNo.length) reasons.push("asked_before");
    if (ruledOut.length) reasons.push("cards_rule_out");
    return { kind: "nobody_fits", reasons: [...reasons, "agent_passed"], names: askedBefore };
  }
  if (input.check) {
    const fullName = (id: string) => friends.find((f) => f.userId === id)!.name;
    const skipped = heldSaidNo.filter((id) => namedIds?.includes(id)).map(nameOf);
    const elsewhere = heldInPlan.length ? existing!.describe(heldInPlan) : { plans: [], working: false };
    return {
      kind: "ready",
      invitees: picked.map((userId) => ({ userId, name: fullName(userId) })),
      named: Boolean(namedIds),
      matched,
      skipped,
      alreadyPlanned: elsewhere.plans,
      alsoWorking: elsewhere.working,
    };
  }
  // Each note is written from that one friend's card alone, so nothing from another friend's
  // card can reach them. A failed note just means no note.
  const invites = await Promise.all(
    picked.map(async (userId) => {
      const friend = eligible.find((f) => f.userId === userId)!;
      const why = await deps.decider
        .writeWhy({ plan: brief, organizerName: firstName(organizerName), friend: { name: firstName(friend.name), card: friend.card } })
        .catch(() => "");
      return { userId, name: firstName(friend.name), why: why.replace(/\s+/g, " ").trim().slice(0, 280) || null };
    }),
  );

  const expiresAt = event ? new Date(event.startAt.getTime() - LEAD_MS) : shape.windowEnd;
  const planId = await db.transaction(async (tx) => {
    // The active-plan cap, re-checked while holding the organizer's row so two starts at once
    // can't both slip under it. The same lock makes a draft's two senders (a tap and a "yes")
    // take turns: the second finds it already sent.
    await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, input.organizerId)).for("update");
    if (input.draftId && !(await draftSendable(tx, input.draftId, input.organizerId, now))) return "draft_gone" as const;
    if ((await activePlanCount(tx, input.organizerId)) >= MAX_ACTIVE_PLANS) return null;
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
        organizerCalendarIgnored: ignoreCalendar,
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
    if (input.draftId) {
      await tx
        .update(schema.planDrafts)
        .set({ status: "sent", planId: plan.id, updatedAt: now })
        .where(eq(schema.planDrafts.id, input.draftId));
    }
    return plan.id;
  });
  if (planId === "draft_gone") return { kind: "draft_gone" };
  if (!planId) return { kind: "too_many_active" };

  // Named friends left out because they were already asked about this event; the user can ask again.
  const skipped = heldSaidNo.filter((id) => namedIds?.includes(id)).map(nameOf);
  // Plans for this event that already include friends left out of this one: those the user can
  // see, and whether their Buddy is also working on one they can't (no names for that one).
  const elsewhere = heldInPlan.length ? existing!.describe(heldInPlan) : { plans: [], working: false };
  log("agents", "plan started", {
    plan: planId,
    origin: input.origin,
    kind: event ? "event" : "flexible",
    invited: invites.length,
    times: candidates.length,
    named: namedIds?.length,
    matched: matched.length || undefined,
    askAgain: askAgain || undefined,
    ignoreCalendar: ignoreCalendar || undefined,
    skipped: skipped.length || undefined,
    inOtherPlan: heldInPlan.length || undefined,
  });
  return {
    kind: "started",
    planId,
    inviteeIds: invites.map((i) => i.userId),
    inviting: namedIds ? invites.map((i) => i.name) : null,
    times: candidates.length,
    skipped,
    alreadyPlanned: elsewhere.plans,
    alsoWorking: elsewhere.working,
    matched,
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
  // A slot too close to start by now can't be offered any more: its answer deadline (start
  // minus the lead) must still be ahead.
  const live = plan.candidates.filter((c) => Date.parse(c.start) > now.getTime() + LEAD_MS);
  const best = award(scoreSlots(live, bids), plan.minAccepts - 1);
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
  let more: { slots: PlanSlot[]; connected: boolean } | null = null;
  // Honors the organizer's "go ahead anyway" (organizerCalendarIgnored) in every round.
  if (first.action === "next_round") {
    const tried = [...before.tried, ...before.candidates];
    const free = await organizerFreeSlots(db, deps, before);
    more = { slots: nextRound(free.slots, tried), connected: free.connected };
  }

  const outcome = await db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    if (!plan || plan.round !== before.round || (plan.status !== "screening" && plan.status !== "negotiating")) return "stale";
    const parts = await getParticipants(tx, planId);
    // The lock may have taken a while: decide (and set deadlines) as of now.
    const now = deps.now();
    const decision = decide(plan, parts, now);
    if (decision.action === "wait") return "wait";
    if (decision.action === "award") return applyAward(tx, plan, parts, decision.best, now);
    if (decision.action === "next_round") {
      if (more === null) return "retry";
      if (!more.slots.length) return applyExpire(tx, plan, parts);
      return applyNextRound(tx, plan, parts, more.slots, more.connected, now);
    }
    return applyExpire(tx, plan, parts);
  });
  if (outcome === "retry") await enqueue(db, { kind: "tally", planId, dedupeKey: `tally:${planId}` });
}

async function applyAward(tx: Tx, plan: Plan, parts: Participant[], best: ScoredSlot, now: Date) {
  const start = new Date(best.slot.start);
  const proposal = plan.proposal + 1;
  const expiresAt = proposalExpiry(plan, start, now);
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

async function applyNextRound(tx: Tx, plan: Plan, parts: Participant[], slots: PlanSlot[], organizerCalendar: boolean, now: Date) {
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
    .set({ attending: false, taskState: "working", calendarChecked: organizerCalendar })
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
  | { kind: "not_pending" }
  // The answer was to an earlier proposal (the time changed since they saw it): nothing changed.
  | { kind: "stale" }
  // The proposal ran out of time before they answered.
  | { kind: "expired" }
  // "Another time" on a plan that can't look for one (a fixed-time event, or already confirmed):
  // nothing changed.
  | { kind: "cannot_reopen" };

export async function respondToPlan(
  db: Db,
  deps: AgentDeps,
  userId: string,
  planId: string,
  decision: "accept" | "decline" | "another_time",
  // The proposal the person saw. An answer to an older one never applies to a newer time.
  proposal: number,
): Promise<RespondResult> {
  return db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    // Read the clock once the lock is held, so the deadline check is as of the answer itself.
    const now = deps.now();
    if (!plan || (plan.status !== "proposed" && plan.status !== "confirmed")) return { kind: "not_pending" };
    if (proposal !== plan.proposal) return { kind: "stale" };
    const parts = await getParticipants(tx, planId);
    if (plan.status === "proposed" && plan.expiresAt <= now) {
      await applyExpire(tx, plan, parts);
      return { kind: "expired" };
    }
    const me = parts.find((p) => p.userId === userId);
    if (!me || !me.attending || me.humanStatus !== "pending") return { kind: "not_pending" };
    const mine = and(eq(schema.planParticipants.planId, planId), eq(schema.planParticipants.userId, userId));
    // Any round: this round's other bids may already hold a slot; the round cap only limits new rounds.
    const canReopen = plan.status === "proposed" && plan.kind === "flexible";
    if (decision === "another_time" && !canReopen) return { kind: "cannot_reopen" };
    await tx
      .update(schema.chatNotices)
      .set({ status: "acted" })
      .where(and(eq(schema.chatNotices.planId, planId), eq(schema.chatNotices.userId, userId)));

    if (decision === "another_time") {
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
          // Back to the plan's own horizon; the next proposal sets its own deadline.
          expiresAt: plan.windowEnd ?? plan.expiresAt,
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
      if (plan.status === "confirmed") {
        // A late yes: add them to the calendar event and tell them it's locked in.
        await enqueue(tx, { kind: "finalize", planId, dedupeKey: `finalize:${planId}` });
        return { kind: "accepted", confirmed: true };
      }
      return { kind: "accepted", confirmed: false };
    }

    // Decline.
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
        // Only people attending this proposal count: a yes to an earlier time doesn't.
        const organizerIn = parts.some((p) => p.role === "organizer" && p.attending && p.humanStatus === "accepted");
        const friendsIn = parts.filter((p) => p.role === "invitee" && p.userId !== userId && p.attending && p.humanStatus === "accepted").length;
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

// Google's id for a plan's event: fixed per plan (base32hex: 0-9 and a-v), so a retried or
// repeated write updates the same event instead of inviting everyone twice.
export function calendarEventIdFor(planId: string) {
  return `bp${planId.replaceAll("-", "")}`;
}

function goingOf(parts: Participant[]) {
  return parts.filter((p) => p.attending && p.humanStatus === "accepted");
}

// Writes (or updates) the event on the organizer's calendar with everyone who's in, then tells
// each of them it's locked in. Runs again for each late yes, which adds that person.
export async function finalize(db: Db, deps: AgentDeps, planId: string) {
  const plan = await getPlan(db, planId);
  if (!plan || plan.status !== "confirmed" || !plan.finalStart || !plan.finalEnd) return;
  const going = goingOf(await getParticipants(db, planId));
  let written: { id: string; deleted?: boolean } | null = null;
  // "none" means the organizer has no Google connection; nothing to write or update.
  if (plan.calendarEventId !== "none" && plan.calendarEventId !== "deleted") {
    const names = await getUserNames(db, going.map((p) => p.userId));
    const brief = await planBrief(db, plan);
    const [listed] = plan.eventId
      ? await db.select({ source: schema.events.source, tags: schema.events.tags }).from(schema.events).where(eq(schema.events.id, plan.eventId))
      : [];
    written = await deps.writeCalendarEvent(plan.organizerId, {
      id: calendarEventIdFor(plan.id),
      summary: plan.title,
      description: [
        brief.event?.url ? `Tickets / RSVP: ${brief.event.url}` : null,
        // Everyone said yes, so it still goes on the calendar, with a warning.
        listed?.tags.includes(UNAVAILABLE_TAG) ? "This event may have changed or been cancelled. Check the link before you go." : null,
        "Planned by your Buddies.",
        // Its terms ask for this; the Calendar tab also reads it (calendar/merge.ts).
        listed?.source === "jambase" ? JAMBASE_CREDIT : null,
      ].filter(Boolean).join("\n"),
      location: brief.event?.venue ?? undefined,
      start: plan.finalStart,
      end: plan.finalEnd,
      attendeeEmails: going.filter((p) => p.role === "invitee").map((p) => names.get(p.userId)?.email).filter((e): e is string => Boolean(e)),
    });
  }
  // "deleted": the organizer removed the event; nobody is told it's on a calendar after that.
  const outcome = written ? (written.deleted ? "deleted" : written.id) : plan.calendarEventId === "deleted" ? "deleted" : "none";
  // Only the people this write included hear it's on the calendar; anyone who said yes during
  // it gets their own finalize (queued by their yes), which includes them.
  await recordFinal(db, deps, planId, outcome, new Set(going.map((p) => p.userId)));
  log("agents", "plan finalized", { plan: planId, calendar: outcome, going: going.length });
}

// Finalizing failed for good (e.g. Google access revoked): the plan is still on, so everyone
// who's in hears that, with a note to check their calendar.
export async function finalizeFailed(db: Db, deps: AgentDeps, planId: string) {
  await recordFinal(db, deps, planId, "failed");
  logError("agents", "calendar write gave up", null, { plan: planId });
}

async function recordFinal(db: Db, deps: AgentDeps, planId: string, calendarEventId: string, covered?: Set<string>) {
  await db.transaction(async (tx) => {
    const plan = await lockPlan(tx, planId);
    if (!plan || plan.status !== "confirmed" || !plan.finalStart || !plan.finalEnd) return;
    const NOT_WRITTEN = ["none", "failed", "deleted"];
    // Keep a real event id once there is one: a later failed update (or a lost Google
    // connection) doesn't erase it, so a later finalize still updates that event, though the
    // people it couldn't add aren't told it's on the calendar.
    const hadEvent = Boolean(plan.calendarEventId && !NOT_WRITTEN.includes(plan.calendarEventId));
    const eventId = hadEvent && (calendarEventId === "failed" || calendarEventId === "none") ? plan.calendarEventId! : calendarEventId;
    const onCalendar = !NOT_WRITTEN.includes(calendarEventId);
    await tx.update(schema.plans).set({ calendarEventId: eventId, updatedAt: deps.now() }).where(eq(schema.plans.id, planId));
    await postMessage(tx, {
      planId,
      kind: "confirmed",
      role: "coordinator",
      round: plan.round,
      data: { slot: { start: plan.finalStart.toISOString(), end: plan.finalEnd.toISOString() }, calendar: onCalendar },
      dedupeKey: `confirmed:${planId}`,
    });
    // One "locked in" per person: the first finalize tells everyone in, later ones only the
    // people who said yes since.
    const told = new Set(
      (
        await tx
          .select({ userId: schema.chatNotices.userId })
          .from(schema.chatNotices)
          .where(and(eq(schema.chatNotices.planId, planId), like(schema.chatNotices.dedupeKey, `notice:${planId}:%:confirmed:%`)))
      ).map((r) => r.userId),
    );
    for (const p of goingOf(await getParticipants(tx, planId))) {
      if (told.has(p.userId)) continue;
      if (onCalendar && covered && !covered.has(p.userId)) continue;
      await enqueue(tx, {
        kind: "surface",
        userId: p.userId,
        planId,
        payload: { kind: "confirmed", seq: plan.proposal, calendarWritten: onCalendar },
        dedupeKey: `surface:${planId}:${p.userId}:confirmed`,
      });
    }
  });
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
