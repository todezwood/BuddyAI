import { and, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { DraftOutcome, DraftPerson, DraftQuestion, DraftRequest } from "@/lib/db/schema";
import type { PickerView } from "@/lib/chat/types";
import { getFriendCards } from "@/lib/friends/store";
import { log } from "@/lib/log";
import {
  LEAD_MS,
  MAX_INVITES,
  MAX_OPTIONS,
  resolveFriendNames,
  startPlan,
  type ExistingPlan,
  type StartPlanInput,
  type StartPlanResult,
} from "./coordinator";
import { firstName } from "./decide";
import type { AgentDeps } from "./deps";
import type { Exec } from "./queue";

// Plan drafts: who a plan started from chat would ask, shown to the user as a card. Nothing
// reaches a friend's Buddy until the user confirms, by tapping Send on the card or by saying yes
// in a later message (Buddy then calls send_plan). Approval is enforced here, never left to the
// model: a draft is sent once, by its owner, from the chat it was made in.

export type Draft = typeof schema.planDrafts.$inferSelect;

// How long a card can wait for an answer (never past 2h before the event).
const DRAFT_TTL_MS = 12 * 60 * 60 * 1000;
// Sends tried from one card (each can run model calls), before the user has to ask Buddy again.
export const MAX_SEND_ATTEMPTS = 3;

export function startInput(organizerId: string, request: DraftRequest): StartPlanInput {
  return {
    organizerId,
    origin: "chat",
    eventRef: request.eventRef,
    activity: request.activity,
    windowStart: request.after ? new Date(request.after) : null,
    windowEnd: request.before ? new Date(request.before) : null,
    startHour: request.startHour,
    askAgain: request.askAgain,
    ignoreOrganizerCalendar: request.evenIfBusy,
  };
}

// The plan's name for the card, and when a fixed-time event starts (null for flexible plans or
// an event Buddy doesn't know: the send reports that).
export async function planTitle(db: Db, request: DraftRequest): Promise<{ title: string; startAt: Date | null }> {
  if (request.eventRef) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(request.eventRef);
    const [event] = await db
      .select({ title: schema.events.title, startAt: schema.events.startAt })
      .from(schema.events)
      .where(isUuid ? eq(schema.events.id, request.eventRef) : eq(schema.events.externalId, request.eventRef));
    if (event) return event;
  }
  return { title: request.activity?.trim() || "Hang out", startAt: null };
}

// Accents never matter; case is kept so a first name only counts when written like a name.
function plain(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "");
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentions(text: string, name: string, caseless: boolean) {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(plain(name))}(?=$|[^\\p{L}\\p{N}])`, caseless ? "iu" : "u").test(plain(text));
}

// Friends the user named in their own messages, newest first. A full name counts in any case; a
// first name only when capitalized, so "I will go" never means a friend called Will. A first name
// that fits several friends becomes a question. This is a cross-check for when Buddy passes no
// names: the user's words are trusted, not the model's.
export function mentionedFriends<F extends { userId: string; name: string }>(friends: F[], texts: string[]) {
  const people: { userId: string; name: string }[] = [];
  const questions: DraftQuestion[] = [];
  const add = (f: F) => {
    if (!people.some((p) => p.userId === f.userId) && people.length < MAX_INVITES) people.push({ userId: f.userId, name: f.name });
  };
  for (const text of texts) {
    for (const f of friends) if (mentions(text, f.name, true)) add(f);
    const byFirst = new Map<string, F[]>();
    for (const f of friends) {
      const first = firstName(f.name);
      if (first.length < 2 || first[0] !== first[0].toUpperCase()) continue;
      if (mentions(text, first, false)) byFirst.set(first, [...(byFirst.get(first) ?? []), f]);
    }
    for (const [first, fits] of byFirst) {
      if (fits.some((f) => people.some((p) => p.userId === f.userId))) continue;
      if (fits.length === 1) add(fits[0]);
      else if (fits.length <= MAX_OPTIONS && !questions.some((q) => q.asked === first)) {
        questions.push({ asked: first, options: fits.map((f) => ({ userId: f.userId, name: f.name })) });
      }
    }
  }
  return { people, questions };
}

export async function createDraft(
  db: Db,
  input: {
    organizerId: string;
    generation: number;
    toolUseId: string;
    anchor: number;
    title: string;
    request: DraftRequest;
    people: DraftPerson[];
    questions: DraftQuestion[];
    unknown: string[];
    empty: "no_fit" | "unknown" | null;
    eventStart: Date | null;
    now: Date;
  },
): Promise<Draft> {
  const { now } = input;
  const expiresAt = new Date(Math.min(now.getTime() + DRAFT_TTL_MS, input.eventStart ? input.eventStart.getTime() - LEAD_MS : Infinity));
  return db.transaction(async (tx) => {
    // One card waits at a time, so a "yes" can only mean the newest one. The organizer's row is
    // locked first so two cards made at once (two tool calls in one turn) take turns instead of
    // both inserting a pending card.
    await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, input.organizerId)).for("update");
    await tx
      .update(schema.planDrafts)
      .set({ status: "replaced", updatedAt: now })
      .where(and(eq(schema.planDrafts.organizerId, input.organizerId), eq(schema.planDrafts.status, "pending")));
    const [row] = await tx
      .insert(schema.planDrafts)
      .values({
        organizerId: input.organizerId,
        generation: input.generation,
        toolUseId: input.toolUseId,
        anchor: input.anchor,
        title: input.title,
        request: input.request,
        people: input.people,
        questions: input.questions,
        unknown: input.unknown,
        empty: input.empty,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row;
  });
}

export async function getDraft(db: Db, organizerId: string, id: string) {
  const [row] = await db
    .select()
    .from(schema.planDrafts)
    .where(and(eq(schema.planDrafts.id, id), eq(schema.planDrafts.organizerId, organizerId)));
  return row;
}

export async function pendingDraft(db: Db, organizerId: string) {
  const [row] = await db
    .select()
    .from(schema.planDrafts)
    .where(and(eq(schema.planDrafts.organizerId, organizerId), eq(schema.planDrafts.status, "pending")));
  return row;
}

// The cards shown by these make_plan_with_friends calls, for putting them back on reload.
export async function draftsByToolUse(db: Db, organizerId: string, toolUseIds: string[]) {
  if (!toolUseIds.length) return new Map<string, Draft>();
  const rows = await db
    .select()
    .from(schema.planDrafts)
    .where(and(eq(schema.planDrafts.organizerId, organizerId), inArray(schema.planDrafts.toolUseId, toolUseIds)));
  return new Map(rows.map((r) => [r.toolUseId, r]));
}

export function draftState(draft: Draft, now: Date): PickerView["state"] {
  return draft.status === "pending" && draft.expiresAt.getTime() <= now.getTime() ? "expired" : draft.status;
}

export function pickerView(draft: Draft, friends: { userId: string; name: string }[], now: Date): PickerView {
  const state = draftState(draft, now);
  return {
    id: draft.id,
    title: draft.title,
    state,
    people: draft.people,
    questions: draft.questions,
    unknown: draft.unknown,
    empty: draft.empty,
    outcome: draft.outcome ?? null,
    invitable: friends.map((f) => ({ userId: f.userId, name: f.name })).sort((a, b) => a.name.localeCompare(b.name)),
    maxInvites: MAX_INVITES,
    canRetry: state === "pending" && draft.attempts < MAX_SEND_ATTEMPTS,
  };
}

export async function loadPickerView(db: Db, draft: Draft, now: Date) {
  return pickerView(draft, await getFriendCards(db, draft.organizerId), now);
}

function names(list: string[]) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

// What the card says after a send, in the user's terms.
export function outcomeForUser(result: StartPlanResult): DraftOutcome {
  switch (result.kind) {
    case "started": {
      const who = result.inviting?.length ? names(result.inviting) : "your friends";
      const skipped = result.skipped.length
        ? ` ${names(result.skipped)} ${result.skipped.length === 1 ? "was" : "were"} already asked about this, so not again.`
        : "";
      return { ok: true, text: `Sent. Checking privately with ${who}. You'll hear back here once a time works.${skipped}` };
    }
    case "organizer_unavailable":
      return { ok: false, text: `Your calendar shows you ${result.reason === "away" ? "away" : "busy"} then, so nothing was sent.`, fix: "even_if_busy" };
    case "no_times":
      return result.reason === "busy"
        ? { ok: false, text: "Your calendar is busy at every time in that window, so nothing was sent.", fix: "even_if_busy" }
        : { ok: false, text: "No time in that window fits the nights you like. Ask Buddy for a different window." };
    case "nobody_fits":
      return result.reasons.includes("asked_before") && result.names.length
        ? { ok: false, text: `${names(result.names)} ${result.names.length === 1 ? "was" : "were"} already asked about this, so nothing was sent.`, fix: "ask_again" }
        : { ok: false, text: "Nobody could be asked for this one, so nothing was sent." };
    case "already_planned":
      return { ok: false, text: "They're already in a plan for this with you, so nothing new was sent. Ask Buddy where it stands." };
    case "too_many_active":
      return { ok: false, text: "You already have 3 plans in progress. Try again once one lands." };
    case "event_passed":
      return { ok: false, text: "That starts too soon to plan around now." };
    case "event_not_found":
      return { ok: false, text: "Buddy can't find that event anymore. Ask Buddy to look it up again." };
    case "draft_gone":
      return { ok: false, text: "This card was already sent or replaced." };
    case "needs_friends":
    case "unknown_friends":
    case "ambiguous_friends":
      return { ok: false, text: "Those friends can't be asked on Buddy right now." };
    case "ready":
      return { ok: false, text: "" };
  }
}

export type SendResult =
  // Nothing was tried. why says what to tell the user.
  | { kind: "refused"; reason: "missing" | "not_pending" | "expired" | "too_many_tries" | "no_one" | "unresolved"; draft?: Draft }
  | { kind: "tried"; result: StartPlanResult; outcome: DraftOutcome; draft: Draft };

// Sends a draft: starts the plan with exactly these friends (the card's people unless the user
// changed them by tap). Safe to call from a tap and a "yes" at once: the coordinator marks the
// draft sent in the plan's own transaction, so only one plan ever starts.
export async function sendDraft(
  db: Db,
  deps: AgentDeps,
  input: {
    organizerId: string;
    draftId: string;
    friendIds?: string[];
    evenIfBusy?: boolean;
    askAgain?: boolean;
    via: "tap" | "chat";
  },
): Promise<SendResult> {
  const { organizerId, via } = input;
  const now = deps.now();
  // Always the draft as it is now, never a copy the caller read earlier.
  const draft = await getDraft(db, organizerId, input.draftId);
  if (!draft) return { kind: "refused", reason: "missing" };
  const state = draftState(draft, now);
  if (state === "expired") return { kind: "refused", reason: "expired", draft };
  if (state !== "pending") return { kind: "refused", reason: "not_pending", draft };
  if (draft.attempts >= MAX_SEND_ATTEMPTS) return { kind: "refused", reason: "too_many_tries", draft };
  if (!input.friendIds && draft.questions.length) return { kind: "refused", reason: "unresolved", draft };
  const friendIds = [...new Set(input.friendIds ?? draft.people.map((p) => p.userId))];
  if (!friendIds.length) return { kind: "refused", reason: "no_one", draft };

  // Send anyway / Ask again count for this attempt only: a later plain Send or "yes" must not
  // inherit them, so they're never saved on the card.
  const request: DraftRequest = {
    ...draft.request,
    askAgain: draft.request.askAgain || Boolean(input.askAgain),
    evenIfBusy: draft.request.evenIfBusy || Boolean(input.evenIfBusy),
  };
  const result = await startPlan(db, deps, { ...startInput(organizerId, request), friendIds, draftId: draft.id });
  const outcome = outcomeForUser(result);
  if (result.kind === "draft_gone") {
    const latest = (await getDraft(db, organizerId, draft.id)) ?? draft;
    return { kind: "tried", result, outcome, draft: latest };
  }

  // On success the card shows who was actually asked: a tap may have changed the list, and anyone
  // already in a live plan for the event was left out.
  let people = draft.people;
  if (result.kind === "started") {
    const friends = await getFriendCards(db, organizerId);
    people = result.inviteeIds.flatMap((id) => {
      const kept = draft.people.find((p) => p.userId === id);
      const friend = friends.find((f) => f.userId === id);
      return kept ? [kept] : friend ? [{ userId: id, name: friend.name, how: "exact" as const }] : [];
    });
  }
  const [updated] = await db
    .update(schema.planDrafts)
    .set({
      outcome,
      attempts: sql`${schema.planDrafts.attempts} + 1`,
      people,
      questions: result.kind === "started" ? [] : draft.questions,
      // A tap is news to Buddy: it's told on the user's next message (draftsForContext).
      ...(via === "tap" ? { tapped: true, contextAnchor: null } : {}),
      updatedAt: now,
    })
    .where(eq(schema.planDrafts.id, draft.id))
    .returning();
  log("agents", "draft send", { draft: draft.id, via, result: result.kind, people: friendIds.length });
  return { kind: "tried", result, outcome, draft: updated };
}

// The user changed who's on the card (removed someone, added a friend, or answered "Which Sam?").
// Saved as they go, so a "yes" in chat sends exactly what the card shows, same as tapping Send.
// answered: the names whose question the user settled, including by picking Neither.
export async function updateDraftSelection(
  db: Db,
  organizerId: string,
  id: string,
  input: { friendIds: string[]; answered: string[] },
  now: Date,
): Promise<Draft | "invalid" | undefined> {
  const draft = await getDraft(db, organizerId, id);
  if (!draft || draftState(draft, now) !== "pending") return draft;
  const friends = await getFriendCards(db, organizerId);
  const friendIds = [...new Set(input.friendIds)];
  if (friendIds.length > MAX_INVITES || friendIds.some((f) => !friends.some((x) => x.userId === f))) return "invalid";
  const people = friendIds.map((userId): DraftPerson => {
    const kept = draft.people.find((p) => p.userId === userId);
    return kept ?? { userId, name: friends.find((f) => f.userId === userId)!.name, how: "exact" };
  });
  const [row] = await db
    .update(schema.planDrafts)
    .set({ people, questions: draft.questions.filter((q) => !input.answered.includes(q.asked)), updatedAt: now })
    .where(and(eq(schema.planDrafts.id, id), eq(schema.planDrafts.organizerId, organizerId), eq(schema.planDrafts.status, "pending")))
    .returning();
  return row ?? (await getDraft(db, organizerId, id));
}

// Cancel from the card. Only a pending draft can be cancelled.
export async function cancelDraft(db: Db, organizerId: string, id: string, now: Date) {
  const [row] = await db
    .update(schema.planDrafts)
    .set({ status: "cancelled", tapped: true, contextAnchor: null, updatedAt: now })
    .where(and(eq(schema.planDrafts.id, id), eq(schema.planDrafts.organizerId, organizerId), eq(schema.planDrafts.status, "pending")))
    .returning();
  return row;
}

// Start over or a new sign-in: no card from before can be sent, and Buddy is never told about a
// tap from before (the fresh chat starts at history length 0, which every old stamp would match).
export async function resetDrafts(exec: Exec, userId: string) {
  await exec
    .update(schema.planDrafts)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(schema.planDrafts.organizerId, userId), eq(schema.planDrafts.status, "pending")));
  await exec
    .update(schema.planDrafts)
    .set({ tapped: false })
    .where(and(eq(schema.planDrafts.organizerId, userId), eq(schema.planDrafts.tapped, true)));
}

// For the chat's per-turn context: cards the user acted on by tap since Buddy last heard, so
// Buddy never asks again about something already sent or cancelled. Stamped like plan notices
// (noticesForContext): a round that was never stored leaves history as long as it was, so the
// next turn includes the line again.
export async function draftsForContext(db: Db, userId: string, historyLength: number): Promise<string | null> {
  const rows = await db
    .update(schema.planDrafts)
    .set({ contextAnchor: historyLength })
    .where(
      and(
        eq(schema.planDrafts.organizerId, userId),
        eq(schema.planDrafts.tapped, true),
        or(isNull(schema.planDrafts.contextAnchor), gte(schema.planDrafts.contextAnchor, historyLength)),
      ),
    )
    .returning();
  if (!rows.length) return null;
  const lines = rows
    .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
    .map((d) => {
      if (d.status === "cancelled") return `- "${d.title}": they tapped Cancel. Nothing was sent; don't suggest it again unless they ask.`;
      const who = d.people.map((p) => p.name).join(", ");
      if (d.status === "sent") return `- "${d.title}": they tapped Send and the plan started (plan ${d.planId}) with ${who}. ${d.outcome?.text ?? ""}`.trim();
      return `- "${d.title}": they tapped Send but it didn't go: ${d.outcome?.text ?? "unknown reason"}`;
    });
  return `Plan cards the user acted on by tapping since their last message:\n${lines.join("\n")}`;
}

// Results that end a plan whoever is on it: no card is shown for these.
const BLOCKING = new Set<StartPlanResult["kind"]>(["needs_friends", "event_not_found", "event_passed", "organizer_unavailable", "no_times", "too_many_active"]);

export type Prepared =
  // No card: the plan can't happen as asked (or the named friends are already in one for it).
  | { kind: "not_started"; result: StartPlanResult }
  // A card for the user to confirm. mentioned: Buddy named nobody, so the user's own words were
  // used. skipped: named friends left off because they were already asked about this event.
  // alreadyPlanned/alsoWorking: named friends left off because they're already in a plan for
  // this event (the ones the user can see, and whether their Buddy is working on one they can't).
  | {
      kind: "draft";
      draft: Draft;
      friends: { userId: string; name: string }[];
      mentioned: boolean;
      skipped: string[];
      alreadyPlanned: ExistingPlan[];
      alsoWorking: boolean;
    };

// make_plan_with_friends: works out who would be asked and writes a draft for the card. Never
// writes a plan or asks anyone. Who's on the card:
//   names Buddy passed, resolved in code (unclear ones become questions, unknown ones are listed)
//   or, when Buddy named nobody, friends the user named in this chat
//   or Buddy's own picks from cards
//   or nobody yet, with every friend offered, when nothing fits: a dropped or unknown name always
//   ends in a card the user can fix with a tap, never a dead end.
export async function prepareDraft(
  db: Db,
  deps: AgentDeps,
  input: {
    organizerId: string;
    named: string[];
    request: DraftRequest;
    toolUseId: string;
    historyLength: number;
    generation: number;
    userTexts: string[];
  },
): Promise<Prepared> {
  const { organizerId, named, request } = input;
  const friends = await getFriendCards(db, organizerId);
  if (!friends.length) return { kind: "not_started", result: { kind: "needs_friends" } };
  const base = { ...startInput(organizerId, request), check: true };

  let people: DraftPerson[] = [];
  let questions: DraftQuestion[] = [];
  let unknown: string[] = [];
  let empty: "no_fit" | "unknown" | null = null;
  let skipped: string[] = [];
  let alreadyPlanned: ExistingPlan[] = [];
  let alsoWorking = false;
  let mentioned = false;
  if (named.length) {
    const resolved = resolveFriendNames(friends, named);
    people = resolved.ids.map((userId) => {
      const name = friends.find((f) => f.userId === userId)!.name;
      const loose = resolved.matched.find((m) => m.userId === userId);
      return loose ? { userId, name, how: "close" as const, asked: loose.asked } : { userId, name, how: "exact" as const };
    });
    questions = resolved.ambiguous.filter((a) => a.options.length);
    unknown = [...resolved.unknown, ...resolved.ambiguous.filter((a) => !a.options.length).map((a) => a.asked)];
  } else {
    // Buddy named nobody: trust the user's own words first.
    const found = mentionedFriends(friends, input.userTexts);
    people = found.people.map((p) => ({ ...p, how: "mentioned" as const }));
    questions = found.questions;
    mentioned = people.length > 0 || questions.length > 0;
  }

  if (people.length && !questions.length) {
    const check = await startPlan(db, deps, { ...base, friendIds: people.map((p) => p.userId) });
    if (check.kind !== "ready") return { kind: "not_started", result: check };
    skipped = check.skipped;
    alreadyPlanned = check.alreadyPlanned;
    alsoWorking = check.alsoWorking;
    people = people.filter((p) => check.invitees.some((i) => i.userId === p.userId));
  } else if (!people.length && !questions.length && !named.length) {
    // The user wants Buddy to choose: its picks go on the card for them to confirm.
    const check = await startPlan(db, deps, base);
    if (check.kind === "ready") people = check.invitees.map((i) => ({ ...i, how: "picked" as const }));
    else if (check.kind === "nobody_fits") empty = "no_fit";
    else return { kind: "not_started", result: check };
  }
  if (!people.length && !questions.length && !empty) empty = "unknown";
  // Nobody settled yet: make sure the plan itself can happen before asking who should come.
  if (!people.length || questions.length) {
    const gate = await startPlan(db, deps, { ...base, friendIds: friends.map((f) => f.userId) });
    if (BLOCKING.has(gate.kind)) return { kind: "not_started", result: gate };
  }

  const { title, startAt } = await planTitle(db, request);
  const draft = await createDraft(db, {
    organizerId,
    generation: input.generation,
    toolUseId: input.toolUseId,
    anchor: input.historyLength,
    title,
    request,
    people,
    questions,
    unknown,
    empty,
    eventStart: startAt,
    now: deps.now(),
  });
  log("agents", "plan draft", {
    user: organizerId,
    draft: draft.id,
    named: named.length,
    people: people.length,
    how: [...new Set(people.map((p) => p.how))].join(",") || undefined,
    questions: questions.length || undefined,
    unknown: unknown.length || undefined,
    empty: empty ?? undefined,
  });
  return { kind: "draft", draft, friends, mentioned, skipped, alreadyPlanned, alsoWorking };
}

export type ChatSend =
  // No card waiting in this chat.
  | { kind: "none" }
  // The card was shown in this same round: the user hasn't answered it yet.
  | { kind: "too_soon" }
  | SendResult;

// send_plan: the user said yes in chat. Only their one waiting card, from this chat, and only in
// a later round than the one that showed it, so Buddy can never approve its own suggestion.
export async function sendPendingDraft(
  db: Db,
  deps: AgentDeps,
  input: { organizerId: string; historyLength: number; generation: number },
): Promise<ChatSend> {
  const draft = await pendingDraft(db, input.organizerId);
  if (!draft || draft.generation !== input.generation) return { kind: "none" };
  if (draft.anchor >= input.historyLength) return { kind: "too_soon" };
  return sendDraft(db, deps, { organizerId: input.organizerId, draftId: draft.id, via: "chat" });
}
