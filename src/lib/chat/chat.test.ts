import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { upsertEvents } from "@/lib/events/store";
import { acceptFriend, requestFriend } from "@/lib/friends/store";
import type { FriendCard, FullProfile } from "@/lib/profile/schemas";
import { approveCard, saveDraftCard, saveFullProfile } from "@/lib/profile/store";
import { buildTurnContext } from "./context";
import { shownEventIds, visibleItems } from "./history";
import { deleteSpotifyData } from "@/lib/music/store";
import { isNewSignIn, resetChat } from "./reset";
import { appendChatTurns, clearChatHistory, getChatHistory, getChatState } from "./store";
import { runTool } from "./tools";

function profile(overrides: Partial<FullProfile["basics"]> = {}, notes: string | null = null): FullProfile {
  return {
    basics: {
      city: "San Francisco, CA",
      neighborhood: "Mission",
      budgetPerEventUsd: 40,
      maxTravelMinutes: 30,
      preferredGroupSize: "small",
      weeknights: true,
      weekends: true,
      availabilityNotes: null,
      ...overrides,
    },
    interests: [{ category: "music", likes: ["techno"], specifics: ["Charlotte de Witte"], level: "high" }],
    travelWishlist: [],
    dietary: [],
    dislikes: [],
    hardNos: [],
    keepPrivate: [],
    notes,
  };
}

const card: FriendCard = {
  summary: "Loves ramen.",
  interests: [{ category: "food", tag: "ramen", level: "high" }],
  notInto: [],
  openTo: { weeknights: true, weekends: true, outOfTownTrips: false },
};

async function setup() {
  const db = await createTestDb();
  const [alex, jordan, sam] = await db
    .insert(schema.users)
    .values([
      { email: "alex@example.com", name: "Alex" },
      { email: "jordan@example.com", name: "Jordan" },
      { email: "sam@example.com", name: "Sam" },
    ])
    .returning();
  const user = { id: alex.id, name: "Alex", city: "San Francisco, CA" };
  return { db, user, jordan: jordan.id, sam: sam.id };
}

const now = new Date("2026-12-05T20:00:00Z");

describe("chat store", () => {
  it("appends rounds without rewriting earlier turns", async () => {
    const { db, user } = await setup();
    const first: BetaMessageParam[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: [{ type: "text", text: "hey" }] },
    ];
    await appendChatTurns(db, user.id, first);
    await appendChatTurns(db, user.id, [{ role: "user", content: "again" }]);
    expect(await getChatHistory(db, user.id)).toEqual([...first, { role: "user", content: "again" }]);
  });

  it("starts over with an empty conversation, for this user only", async () => {
    const { db, user, jordan } = await setup();
    await appendChatTurns(db, user.id, [{ role: "user", content: "hi" }]);
    await appendChatTurns(db, jordan, [{ role: "user", content: "yo" }]);
    await clearChatHistory(db, user.id);
    expect(await getChatHistory(db, user.id)).toEqual([]);
    expect(await getChatHistory(db, jordan)).toEqual([{ role: "user", content: "yo" }]);
    await appendChatTurns(db, user.id, [{ role: "user", content: "fresh" }]);
    expect(await getChatHistory(db, user.id)).toEqual([{ role: "user", content: "fresh" }]);
  });

  it("doesn't store a round that started before Start over", async () => {
    const { db, user } = await setup();
    // Round 1 starts on an empty conversation, then the user erases it mid-reply.
    const before = await getChatState(db, user.id);
    await clearChatHistory(db, user.id);
    expect(await appendChatTurns(db, user.id, [{ role: "user", content: "old" }], before.generation)).toBe(false);
    expect(await getChatHistory(db, user.id)).toEqual([]);

    // Same when the conversation already had turns.
    const now = await getChatState(db, user.id);
    expect(await appendChatTurns(db, user.id, [{ role: "user", content: "a" }], now.generation)).toBe(true);
    const mid = await getChatState(db, user.id);
    await clearChatHistory(db, user.id);
    expect(await appendChatTurns(db, user.id, [{ role: "user", content: "b" }], mid.generation)).toBe(false);
    expect(await getChatHistory(db, user.id)).toEqual([]);

    // A round that starts after Start over is stored.
    const after = await getChatState(db, user.id);
    expect(await appendChatTurns(db, user.id, [{ role: "user", content: "c" }], after.generation)).toBe(true);
    expect(await getChatHistory(db, user.id)).toEqual([{ role: "user", content: "c" }]);
  });
});

describe("chat reset", () => {
  it("erases the conversation, bumps its generation and hides every plan notice", async () => {
    const { db, user, jordan } = await setup();
    await appendChatTurns(db, user.id, [{ role: "user", content: "hi" }], 0);
    const [plan] = await db
      .insert(schema.plans)
      .values({
        organizerId: jordan,
        origin: "scout",
        kind: "flexible",
        title: "Ramen",
        windowStart: now,
        windowEnd: new Date(now.getTime() + 86400_000),
        expiresAt: new Date(now.getTime() + 86400_000),
      })
      .returning();
    await db.insert(schema.chatNotices).values({ userId: user.id, planId: plan.id, kind: "suggestion", text: "Ramen?", proposal: 1, dedupeKey: "k1", anchor: 1 });

    await resetChat(db, user.id);
    expect(await getChatState(db, user.id)).toEqual({ messages: [], generation: 1 });
    const notices = await db.select().from(schema.chatNotices);
    expect(notices.map((n) => n.hidden)).toEqual([true]);
  });

  it("starts fresh on a new sign-in, but not when the same person reconnects Google", () => {
    expect(isNewSignIn(undefined, "a")).toBe(true);
    expect(isNewSignIn("b", "a")).toBe(true);
    expect(isNewSignIn("a", "a")).toBe(false);
  });
});

describe("turn context", () => {
  it("includes only the user's own Full Profile, and repeats it only when it changes", async () => {
    const { db, user, jordan } = await setup();
    await saveFullProfile(db, user.id, profile({}, "alex-secret-note"));
    await saveFullProfile(db, jordan, profile({ budgetPerEventUsd: 999 }, "jordan-secret-note"));

    const first = await buildTurnContext(db, user, [], now);
    expect(first).toContain("Saturday, December 5, 2026");
    expect(first).toContain("alex-secret-note");
    expect(first).not.toContain("jordan-secret-note");
    expect(first).not.toContain("999");

    const history: BetaMessageParam[] = [
      { role: "user", content: "hi" },
      { role: "system", content: first },
    ];
    const second = await buildTurnContext(db, user, history, now);
    expect(second).not.toContain("my_profile");

    await saveFullProfile(db, user.id, profile({}, "updated-note"));
    expect(await buildTurnContext(db, user, history, now)).toContain("updated-note");
  });

  it("adds the spoken-reply note only to voice messages, scoped to that one reply", async () => {
    const { db, user } = await setup();
    await saveFullProfile(db, user.id, profile({}, "alex-secret-note"));

    const typed = await buildTurnContext(db, user, [], now);
    expect(typed).not.toContain("read aloud");

    const spoken = await buildTurnContext(db, user, [], now, "voice");
    expect(spoken).toContain("read aloud");
    expect(spoken).toContain("This applies to this reply only.");
    expect(spoken).toContain("alex-secret-note");

    // A voice message's context in the history doesn't stop the profile from being deduplicated.
    const history: BetaMessageParam[] = [
      { role: "user", content: "hi" },
      { role: "system", content: spoken },
    ];
    const next = await buildTurnContext(db, user, history, now);
    expect(next).not.toContain("my_profile");
    expect(next).not.toContain("read aloud");
  });
});

describe("chat tools", () => {
  it("tells Buddy when Luma or Spotify isn't connected instead of failing", async () => {
    const { db, user } = await setup();
    const luma = await runTool(db, user, "search_luma_events", { query: "techno" });
    expect(luma.isError).toBeFalsy();
    expect(luma.content).toContain("Luma isn't connected");
    const music = await runTool(db, user, "find_music_shows", {});
    expect(music.content).toContain("Spotify isn't connected");
  });

  it("rejects invalid input and unknown tools", async () => {
    const { db, user } = await setup();
    expect((await runTool(db, user, "search_luma_events", { query: "" })).isError).toBe(true);
    expect((await runTool(db, user, "search_luma_events", { query: "x", after: "friday" })).isError).toBe(true);
    expect((await runTool(db, user, "show_event_cards", { event_ids: [] })).isError).toBe(true);
    expect((await runTool(db, user, "create_event", {})).isError).toBe(true);
  });

  it("shows cards only for events that exist", async () => {
    const { db, user } = await setup();
    await upsertEvents(db, [
      {
        source: "luma",
        externalId: "luma:evt-1",
        title: "Warehouse Rave",
        url: "https://luma.com/rave",
        startAt: "2026-12-12T05:00:00.000Z",
        endAt: null,
        timezone: "America/Los_Angeles",
        venue: "123 Main St",
        neighborhood: "SoMa",
        priceCents: 2500,
        soldOut: false,
        coverUrl: null,
        tags: ["techno"],
      },
    ]);
    const shown = await runTool(db, user, "show_event_cards", { event_ids: ["luma:evt-1", "luma:nope"] });
    expect(shown.cards?.map((c) => c.title)).toEqual(["Warehouse Rave"]);
    expect(shown.content).toContain("luma:nope");
    expect((await runTool(db, user, "show_event_cards", { event_ids: ["luma:nope"] })).isError).toBe(true);
  });

  it("shows cards soonest first, whatever order Buddy gave", async () => {
    const { db, user } = await setup();
    const event = (id: string, startAt: string) => ({
      source: "luma" as const,
      externalId: `luma:${id}`,
      title: id,
      url: `https://luma.com/${id}`,
      startAt,
      endAt: null,
      timezone: "America/Los_Angeles",
      venue: null,
      neighborhood: null,
      priceCents: null,
      soldOut: false,
      coverUrl: null,
      tags: [],
    });
    await upsertEvents(db, [event("wed", "2026-12-10T03:00:00.000Z"), event("thu", "2026-12-11T03:00:00.000Z"), event("tue", "2026-12-09T03:00:00.000Z")]);
    const shown = await runTool(db, user, "show_event_cards", { event_ids: ["luma:wed", "luma:thu", "luma:tue"] });
    expect(shown.cards?.map((c) => c.title)).toEqual(["tue", "wed", "thu"]);
    expect(JSON.parse(shown.content).shown).toEqual(["luma:tue", "luma:wed", "luma:thu"]);
  });

  it("returns approved cards of accepted friends only, never Full Profiles", async () => {
    const { db, user, jordan, sam } = await setup();
    expect((await runTool(db, user, "get_friend_cards", {})).content).toContain("no friends");

    await saveFullProfile(db, jordan, profile({}, "jordan-secret-note"));
    await saveDraftCard(db, jordan, card);
    await approveCard(db, jordan, card);
    await requestFriend(db, user.id, "jordan@example.com");
    await acceptFriend(db, jordan, user.id);
    // Sam has an approved card but never accepted the request.
    await saveDraftCard(db, sam, { ...card, summary: "Sam's card" });
    await approveCard(db, sam, { ...card, summary: "Sam's card" });
    await requestFriend(db, user.id, "sam@example.com");

    const result = await runTool(db, user, "get_friend_cards", {});
    expect(JSON.parse(result.content).friends).toEqual([{ name: "Jordan", card }]);
    expect(result.content).not.toContain("jordan-secret-note");
  });
});

describe("visible history", () => {
  it("hides context, tool results and thinking, and shows picked events as cards", () => {
    const messages: BetaMessageParam[] = [
      { role: "user", content: "anything this weekend?" },
      { role: "system", content: "It is now ..." },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "tool_use", id: "t1", name: "show_event_cards", input: { event_ids: ["luma:evt-1", "luma:skipped"] } },
        ],
      },
      {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: JSON.stringify({ shown: ["luma:evt-1"], skipped: [] }) }],
      },
      { role: "assistant", content: [{ type: "text", text: "This one's right up your alley." }] },
    ];
    const eventCard = {
      id: "luma:evt-1",
      source: "luma",
      title: "Warehouse Rave",
      url: "https://luma.com/rave",
      startAt: "2026-12-12T05:00:00.000Z",
      timezone: null,
      venue: null,
      neighborhood: null,
      priceCents: null,
      soldOut: false,
      coverUrl: null,
    };
    expect(shownEventIds(messages)).toEqual(["luma:evt-1"]);
    expect(visibleItems(messages, new Map([[eventCard.id, eventCard]]))).toEqual([
      { kind: "user", text: "anything this weekend?" },
      { kind: "cards", cards: [eventCard] },
      { kind: "buddy", text: "This one's right up your alley." },
    ]);
  });

  it("shows no cards for a show_event_cards call that failed", () => {
    const messages: BetaMessageParam[] = [
      { role: "user", content: "show me" },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "show_event_cards", input: { event_ids: ["luma:evt-1"] } }],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Invalid input", is_error: true }] },
    ];
    expect(shownEventIds(messages)).toEqual([]);
    expect(visibleItems(messages, new Map())).toEqual([{ kind: "user", text: "show me" }]);
  });
});

describe("Spotify disconnect on a rejected token", () => {
  it("keeps a connection that another lookup already refreshed", async () => {
    const { db, user } = await setup();
    await db.insert(schema.spotifyConnections).values({ userId: user.id, spotifyUserId: "s1", refreshToken: "new" });
    expect(await deleteSpotifyData(db, user.id, { onlyIfRefreshToken: "old" })).toBe(false);
    expect(await db.select().from(schema.spotifyConnections)).toHaveLength(1);
    expect(await deleteSpotifyData(db, user.id, { onlyIfRefreshToken: "new" })).toBe(true);
    expect(await db.select().from(schema.spotifyConnections)).toHaveLength(0);
  });
});
