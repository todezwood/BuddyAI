import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { schema, type Db } from "@/lib/db";
import type { DraftRequest } from "@/lib/db/schema";
import { visibleItems, planToolUseIds, userTexts } from "@/lib/chat/history";
import { resetChat } from "@/lib/chat/reset";
import { clearChatHistory } from "@/lib/chat/store";
import { approveCard, saveDraftCard, saveFullProfile } from "@/lib/profile/store";
import {
  cancelDraft,
  draftsForContext,
  mentionedFriends,
  outcomeForUser,
  pickerView,
  prepareDraft,
  sendDraft,
  sendPendingDraft,
  updateDraftSelection,
  type Draft,
} from "./drafts";
import { zonedTime } from "./slots";
import { busyAt, card, fakeDecider, makeDeps, network, profile } from "./test-helpers";

// Monday 7 Dec 2026, 10am in San Francisco.
const NOW = new Date("2026-12-07T18:00:00Z");

async function addConcert(db: Db, day = "2026-12-10", hour = 21) {
  const start = zonedTime(day, hour);
  await db.insert(schema.events).values({
    source: "ticketmaster",
    externalId: "tm:calvin",
    title: "Calvin Harris",
    url: "https://example.com/calvin",
    startAt: start,
    endAt: new Date(start.getTime() + 3 * 3600_000),
    venue: "Bill Graham",
    tags: ["EDM", "concerts"],
  });
}

const concert: DraftRequest = { eventRef: "tm:calvin", activity: null, after: null, before: null, startHour: null, askAgain: false, evenIfBusy: false };

// Another friend of Alex's, so names can clash.
async function addFriend(db: Db, alex: string, name: string, email: string) {
  const [user] = await db.insert(schema.users).values({ email, name }).returning();
  await saveFullProfile(db, user.id, profile());
  await saveDraftCard(db, user.id, card());
  await approveCard(db, user.id, card());
  const [a, b] = alex < user.id ? [alex, user.id] : [user.id, alex];
  await db.insert(schema.connections).values({ userA: a, userB: b, status: "accepted", requestedBy: alex });
  return user.id;
}

async function setup(opts: { pickNobody?: boolean; calendars?: Parameters<typeof makeDeps>[0]["calendars"] } = {}) {
  const net = await network();
  await addConcert(net.db);
  const { decider, calls } = fakeDecider();
  if (opts.pickNobody) {
    decider.pickFriends = async (input) => {
      calls.pick.push(input);
      return { invite: [] };
    };
  }
  const made = makeDeps({ decider, now: NOW, calendars: opts.calendars });
  const prepare = (named: string[], extra: { userTexts?: string[]; historyLength?: number; request?: Partial<DraftRequest>; toolUseId?: string } = {}) =>
    prepareDraft(net.db, made.deps, {
      organizerId: net.alex,
      named,
      request: { ...concert, ...extra.request },
      toolUseId: extra.toolUseId ?? "toolu_1",
      historyLength: extra.historyLength ?? 4,
      generation: 0,
      userTexts: extra.userTexts ?? [],
    });
  const draftOf = async (named: string[], extra: Parameters<typeof prepare>[1] = {}) => {
    const prepared = await prepare(named, extra);
    if (prepared.kind !== "draft") throw new Error(`expected a draft, got ${JSON.stringify(prepared)}`);
    return prepared.draft;
  };
  return { ...net, ...made, calls, prepare, draftOf };
}

async function counts(db: Db) {
  return {
    plans: (await db.select().from(schema.plans)).length,
    participants: (await db.select().from(schema.planParticipants)).length,
    tasks: (await db.select().from(schema.agentTasks)).length,
  };
}

describe("plan cards: nothing is sent before the user confirms", () => {
  it("shows a named friend on the card and asks nobody", async () => {
    const { db, prepare, calls, jordan } = await setup();
    const prepared = await prepare(["Jordan Lee"]);
    expect(prepared).toMatchObject({ kind: "draft", draft: { status: "pending", title: "Calvin Harris", people: [{ userId: jordan, name: "Jordan Lee", how: "exact" }] } });
    expect(await counts(db)).toEqual({ plans: 0, participants: 0, tasks: 0 });
    expect(calls.pick).toHaveLength(0);
    expect(calls.why).toHaveLength(0);
  });

  it("says which friend a loose name was taken to mean", async () => {
    const { draftOf, jordan } = await setup();
    const draft = await draftOf(["Jordn"]);
    expect(draft.people).toEqual([{ userId: jordan, name: "Jordan Lee", how: "close", asked: "Jordn" }]);
  });

  it("uses the friend the user named when Buddy drops the name", async () => {
    const { draftOf, calls, jordan } = await setup({ pickNobody: true });
    const draft = await draftOf([], { userTexts: ["Then use that name, please", "Yes", "Can you plan the Calvin Harris show with Jordan?"] });
    expect(draft.people).toEqual([{ userId: jordan, name: "Jordan Lee", how: "mentioned" }]);
    expect(calls.pick).toHaveLength(0);
  });

  it("puts Buddy's own picks on the card when the user wants Buddy to choose", async () => {
    const { draftOf, jordan, sam } = await setup();
    const draft = await draftOf([], { userTexts: ["find me someone to go with"] });
    // Friend order isn't guaranteed: check who, not in what order.
    const picks = draft.people.map((p) => [p.userId, p.how]);
    expect(picks).toHaveLength(2);
    expect(picks).toEqual(expect.arrayContaining([
      [jordan, "picked"],
      [sam, "picked"],
    ]));
  });

  it("still shows a card with every friend to pick from when Buddy finds no fit", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup({ pickNobody: true });
    const draft = await draftOf([]);
    expect(draft).toMatchObject({ people: [], empty: "no_fit" });
    const view = pickerView(draft, [{ userId: jordan, name: "Jordan Lee" }], NOW);
    expect(view.invitable).toEqual([{ userId: jordan, name: "Jordan Lee" }]);

    const sent = await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviting: ["Jordan"] }, outcome: { ok: true } });
    const invited = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"));
    expect(invited.map((p) => p.userId)).toEqual([jordan]);
  });

  it("shows a card for an unknown name instead of giving up", async () => {
    const { draftOf } = await setup();
    const draft = await draftOf(["Bob"]);
    expect(draft).toMatchObject({ people: [], unknown: ["Bob"], empty: "unknown" });
  });

  it("asks which one when a name fits two friends, and won't send until it's settled", async () => {
    const { db, deps, draftOf, alex, sam } = await setup();
    const samLee = await addFriend(db, alex, "Sam Lee", "samlee@example.com");
    const draft = await draftOf(["Sam"]);
    expect(draft.questions).toEqual([
      {
        asked: "Sam",
        options: expect.arrayContaining([
          { userId: sam, name: "Sam Park" },
          { userId: samLee, name: "Sam Lee" },
        ]),
      },
    ]);
    expect(await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 10, generation: 0 })).toMatchObject({ kind: "refused", reason: "unresolved" });
    // A tap names exactly one of them.
    const sent = await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [samLee], via: "tap" });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviting: ["Sam"], inviteeIds: [samLee] } });
    const invited = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"));
    expect(invited.map((p) => p.userId)).toEqual([samLee]);
  });

  it("says so when a named friend is left off because they're already in a plan for it", async () => {
    const { db, deps, draftOf, alex, jordan, sam } = await setup();
    const first = await draftOf(["Sam"], { toolUseId: "a" });
    await sendDraft(db, deps, { organizerId: alex, draftId: first.id, friendIds: [sam], via: "tap" });
    const prepared = await prepareDraft(db, deps, {
      organizerId: alex,
      named: ["Jordan", "Sam"],
      request: concert,
      toolUseId: "b",
      historyLength: 8,
      generation: 0,
      userTexts: [],
    });
    expect(prepared).toMatchObject({ kind: "draft", draft: { people: [{ userId: jordan }] }, alreadyPlanned: [{ title: "Calvin Harris" }] });
    const { describeDraft } = await import("./chat-tools");
    if (prepared.kind === "draft") expect(describeDraft(prepared, 2)).toMatch(/already a plan for this event/);
  });

  it("doesn't take a lowercase word for a friend's first name", () => {
    const friends = [
      { userId: "w", name: "Will Chen" },
      { userId: "j", name: "Jarmar Ledesma" },
    ];
    expect(mentionedFriends(friends, ["I will go if it's free"]).people).toEqual([]);
    expect(mentionedFriends(friends, ["Will is coming"]).people).toEqual([{ userId: "w", name: "Will Chen" }]);
    expect(mentionedFriends(friends, ["plan it with jarmar ledesma"]).people).toEqual([{ userId: "j", name: "Jarmar Ledesma" }]);
    expect(mentionedFriends(friends, ["Jarmarr?"]).people).toEqual([]);
  });

  it("only blocks the card for a plan that can't happen at all", async () => {
    const { prepare } = await setup({ calendars: {} });
    const noEvent = await prepare(["Jordan"], { request: { eventRef: "tm:nope" } });
    expect(noEvent).toEqual({ kind: "not_started", result: { kind: "event_not_found" } });
  });

  it("goes back to the user when they're busy, and makes the card once they say go ahead", async () => {
    const net = await network();
    await addConcert(net.db);
    const { decider } = fakeDecider();
    const { deps } = makeDeps({ decider, now: NOW, calendars: { [net.alex]: { busy: [busyAt("2026-12-10", 21)] } } });
    const input = (evenIfBusy: boolean) => ({
      organizerId: net.alex,
      named: ["Jordan"],
      request: { ...concert, evenIfBusy },
      toolUseId: "t",
      historyLength: 2,
      generation: 0,
      userTexts: [],
    });
    expect(await prepareDraft(net.db, deps, input(false))).toEqual({ kind: "not_started", result: { kind: "organizer_unavailable", reason: "busy" } });
    const prepared = await prepareDraft(net.db, deps, input(true));
    expect(prepared.kind).toBe("draft");
    expect(await sendPendingDraft(net.db, deps, { organizerId: net.alex, historyLength: 4, generation: 0 })).toMatchObject({
      kind: "tried",
      result: { kind: "started" },
    });
  });
});

describe("plan cards: only the user's confirmation sends one", () => {
  it("won't send a card in the round that showed it, and sends it after the user answers", async () => {
    const { db, deps, prepare, alex } = await setup();
    await prepare(["Jordan"], { historyLength: 4 });
    expect(await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 4, generation: 0 })).toEqual({ kind: "too_soon" });
    expect(await counts(db)).toMatchObject({ plans: 0 });
    const sent = await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 8, generation: 0 });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviting: ["Jordan"] }, draft: { status: "sent" } });
    expect(await counts(db)).toMatchObject({ plans: 1 });
  });

  it("starts exactly one plan when a tap and a yes arrive together", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup();
    const draft = await draftOf(["Jordan"]);
    const [tap, chat] = await Promise.all([
      sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" }),
      sendPendingDraft(db, deps, { organizerId: alex, historyLength: 10, generation: 0 }),
    ]);
    const kinds = [tap, chat].map((r) => (r.kind === "tried" ? r.result.kind : r.kind));
    expect(kinds.filter((k) => k === "started")).toHaveLength(1);
    expect(await counts(db)).toMatchObject({ plans: 1 });
  });

  it("has nothing to send after Start over", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup();
    const draft = await draftOf(["Jordan"]);
    await resetChat(db, alex);
    expect(await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 10, generation: 1 })).toEqual({ kind: "none" });
    expect(await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" })).toMatchObject({ kind: "refused", reason: "not_pending" });
    expect(await counts(db)).toMatchObject({ plans: 0 });
  });

  it("can't send a card a reply from before Start over wrote afterwards", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup();
    await clearChatHistory(db, alex); // Start over: the chat is now generation 1.
    const stale = await draftOf(["Jordan"]); // ...but an old reply still writes a generation-0 card.
    expect(await sendDraft(db, deps, { organizerId: alex, draftId: stale.id, friendIds: [jordan], via: "tap" })).toMatchObject({
      kind: "tried",
      result: { kind: "draft_gone" },
    });
    expect(await counts(db)).toMatchObject({ plans: 0 });
  });

  it("can't send a card that timed out or was replaced", async () => {
    const { db, deps, clock, draftOf, alex, jordan, sam } = await setup();
    const first = await draftOf(["Jordan"], { toolUseId: "a" });
    const second = await draftOf(["Sam"], { toolUseId: "b" });
    expect(await sendDraft(db, deps, { organizerId: alex, draftId: first.id, friendIds: [jordan], via: "tap" })).toMatchObject({ kind: "refused", reason: "not_pending" });
    clock.now = new Date(NOW.getTime() + 13 * 3600_000);
    expect(await sendDraft(db, deps, { organizerId: alex, draftId: second.id, friendIds: [sam], via: "tap" })).toMatchObject({ kind: "refused", reason: "expired" });
    expect(await counts(db)).toMatchObject({ plans: 0 });
  });

  it("never asks someone who isn't the user's friend", async () => {
    const { db, deps, draftOf, alex } = await setup();
    const draft = await draftOf(["Jordan"]);
    const stranger = (await db.insert(schema.users).values({ email: "x@example.com", name: "Stranger" }).returning())[0].id;
    const sent = await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [stranger], via: "tap" });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "unknown_friends" } });
    expect(await counts(db)).toMatchObject({ plans: 0 });
  });

  it("sends what the card shows when the user edits it and then says yes", async () => {
    const { db, deps, draftOf, alex, jordan, sam } = await setup();
    const draft = await draftOf(["Jordan"]);
    // The user removes Jordan and adds Sam on the card, then replies "yes" in chat.
    expect(await updateDraftSelection(db, alex, draft.id, { friendIds: [sam], answered: [] }, NOW)).toMatchObject({ people: [{ userId: sam, name: "Sam Park" }] });
    const sent = await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 10, generation: 0 });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviteeIds: [sam] } });
    const invited = await db.select().from(schema.planParticipants).where(eq(schema.planParticipants.role, "invitee"));
    expect(invited.map((p) => p.userId)).toEqual([sam]);
    expect(invited.map((p) => p.userId)).not.toContain(jordan);
  });

  it("lets a yes send once the user answers which Sam on the card", async () => {
    const { db, deps, draftOf, alex, sam } = await setup();
    const samLee = await addFriend(db, alex, "Sam Lee", "samlee@example.com");
    const draft = await draftOf(["Sam"]);
    await updateDraftSelection(db, alex, draft.id, { friendIds: [samLee], answered: ["Sam"] }, NOW);
    const sent = await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 10, generation: 0 });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviteeIds: [samLee] } });
    expect(sent.kind === "tried" && sent.result.kind === "started" && sent.result.inviteeIds).not.toContain(sam);
  });

  it("won't save a card edit that adds someone who isn't a friend, or change a sent card", async () => {
    const { db, deps, draftOf, alex, jordan, sam } = await setup();
    const draft = await draftOf(["Jordan"]);
    const stranger = (await db.insert(schema.users).values({ email: "x@example.com", name: "Stranger" }).returning())[0].id;
    expect(await updateDraftSelection(db, alex, draft.id, { friendIds: [stranger], answered: [] }, NOW)).toBe("invalid");
    await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" });
    const after = await updateDraftSelection(db, alex, draft.id, { friendIds: [sam], answered: [] }, NOW);
    expect(after).toMatchObject({ status: "sent", people: [{ userId: jordan }] });
  });

  it("lists only the friends who were actually asked on a sent card", async () => {
    const { db, deps, draftOf, alex, jordan, sam } = await setup();
    const first = await draftOf(["Sam"], { toolUseId: "a" });
    await sendDraft(db, deps, { organizerId: alex, draftId: first.id, friendIds: [sam], via: "tap" });
    // Sam is already in a plan for this event; the user adds Sam back on a new card anyway.
    const second = await draftOf(["Jordan"], { toolUseId: "b", historyLength: 8 });
    const sent = await sendDraft(db, deps, { organizerId: alex, draftId: second.id, friendIds: [jordan, sam], via: "tap" });
    expect(sent).toMatchObject({ kind: "tried", result: { kind: "started", inviteeIds: [jordan] } });
    expect(sent.kind === "tried" && sent.draft.people.map((p) => p.userId)).toEqual([jordan]);
  });

  it("uses Send anyway and Ask again for that one try only", async () => {
    const { db, deps, draftOf, alex } = await setup();
    const draft = await draftOf(["Jordan"]);
    const stranger = (await db.insert(schema.users).values({ email: "x@example.com", name: "Stranger" }).returning())[0].id;
    const tried = await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [stranger], evenIfBusy: true, askAgain: true, via: "tap" });
    expect(tried).toMatchObject({ kind: "tried", draft: { status: "pending", request: { evenIfBusy: false, askAgain: false } } });
  });

  it("offers a one-tap fix for a send that didn't go", () => {
    expect(outcomeForUser({ kind: "organizer_unavailable", reason: "busy" })).toMatchObject({ ok: false, fix: "even_if_busy" });
    expect(outcomeForUser({ kind: "nobody_fits", reasons: ["asked_before"], names: ["Jordan"] })).toMatchObject({ fix: "ask_again" });
    expect(outcomeForUser({ kind: "too_many_active" }).fix).toBeUndefined();
  });

  it("tells Buddy about a tap once, and again if that round was never stored", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup();
    const draft = await draftOf(["Jordan"]);
    await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" });
    expect(await draftsForContext(db, alex, 6)).toMatch(/tapped Send and the plan started .* with Jordan Lee/);
    expect(await draftsForContext(db, alex, 6)).toMatch(/tapped Send/);
    expect(await draftsForContext(db, alex, 9)).toBeNull();

    const next = await draftOf(["Sam"], { toolUseId: "c" });
    await cancelDraft(db, alex, next.id, NOW);
    expect(await draftsForContext(db, alex, 9)).toMatch(/tapped Cancel/);
  });

  it("never tells Buddy about a tap from before Start over", async () => {
    const { db, deps, draftOf, alex, jordan } = await setup();
    const draft = await draftOf(["Jordan"]);
    await sendDraft(db, deps, { organizerId: alex, draftId: draft.id, friendIds: [jordan], via: "tap" });
    await resetChat(db, alex);
    expect(await draftsForContext(db, alex, 0)).toBeNull();
  });

  it("doesn't tell Buddy about a send it made itself", async () => {
    const { db, deps, prepare, alex } = await setup();
    await prepare(["Jordan"]);
    await sendPendingDraft(db, deps, { organizerId: alex, historyLength: 8, generation: 0 });
    expect(await draftsForContext(db, alex, 8)).toBeNull();
  });
});

describe("plan cards in the chat history", () => {
  it("puts each card back where Buddy showed it, and reads only the user's own words", () => {
    const history = [
      { role: "user" as const, content: "plan Calvin Harris with Jordan" },
      { role: "system" as const, content: "context" },
      {
        role: "assistant" as const,
        content: [
          { type: "text" as const, text: "Here's who I'd ask:" },
          { type: "tool_use" as const, id: "toolu_1", name: "make_plan_with_friends", input: {} },
        ],
      },
      { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "toolu_1", content: "Showed the user a card" }] },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "Send it?" }] },
    ];
    expect(planToolUseIds(history)).toEqual(["toolu_1"]);
    expect(userTexts(history)).toEqual(["plan Calvin Harris with Jordan"]);
    const picker = pickerView({ id: "d1", title: "Calvin Harris", status: "pending", people: [], questions: [], unknown: [], empty: null, outcome: null, attempts: 0, expiresAt: new Date(NOW.getTime() + 1000) } as unknown as Draft, [], NOW);
    expect(visibleItems(history, new Map(), new Map([["toolu_1", picker]])).map((i) => i.kind)).toEqual(["user", "buddy", "picker", "buddy"]);
  });
});
