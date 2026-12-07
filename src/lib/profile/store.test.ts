import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, schema } from "@/lib/db";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { cardLimitProblem, FRIEND_CARD_LIMITS, FriendCardSchema, FullProfileSchema, type FriendCard, type FullProfile } from "./schemas";
import {
  appendTurns,
  approveCard,
  getConversation,
  getFullProfile,
  getOnboardingStage,
  getOwnCard,
  saveDraftCard,
  saveFullProfile,
} from "./store";

const card: FriendCard = {
  summary: "Loves EDM shows and trying new ramen spots.",
  interests: [{ category: "music", tag: "EDM concerts", level: "high" }],
  notInto: ["sports games"],
  openTo: { weeknights: true, weekends: true, outOfTownTrips: false },
};

const profile: FullProfile = {
  basics: {
    city: "Oakland, CA",
    neighborhood: "Temescal",
    budgetPerEventUsd: 60,
    maxTravelMinutes: 40,
    preferredGroupSize: "small",
    weeknights: true,
    weekends: true,
    availabilityNotes: null,
  },
  interests: [{ category: "music", likes: ["EDM"], specifics: ["Fred again.."], level: "high" }],
  travelWishlist: ["Japan"],
  dietary: ["vegetarian"],
  dislikes: ["sports games"],
  hardNos: [],
  keepPrivate: ["my job"],
  notes: null,
};

async function setup() {
  const db = await createTestDb();
  const [user] = await db.insert(schema.users).values({ email: "a@example.com", name: "Alex" }).returning();
  return { db, userId: user.id };
}

describe("Friend Card privacy", () => {
  it("strips anything that isn't a Friend Card field, such as budget or neighborhood", () => {
    const parsed = FriendCardSchema.parse({ ...card, budgetPerEventUsd: 60, neighborhood: "Temescal" });
    expect(parsed).not.toHaveProperty("budgetPerEventUsd");
    expect(parsed).not.toHaveProperty("neighborhood");
  });

  it("strips private fields smuggled into the approval form", async () => {
    const { db, userId } = await setup();
    await saveDraftCard(db, userId, card);
    await approveCard(db, userId, { ...card, dietary: ["vegetarian"], basics: profile.basics });
    const own = await getOwnCard(db, userId);
    expect(Object.keys(own!.card).sort()).toEqual(["interests", "notInto", "openTo", "summary"]);
  });

  it("refuses an oversized card on approval but still reads older ones", async () => {
    const { db, userId } = await setup();
    const huge = { ...card, summary: "x".repeat(FRIEND_CARD_LIMITS.summary + 1) };
    await saveDraftCard(db, userId, huge);
    await expect(approveCard(db, userId, huge)).rejects.toThrow();
    const many = { ...card, notInto: Array.from({ length: FRIEND_CARD_LIMITS.notInto + 1 }, (_, i) => `thing ${i}`) };
    await expect(approveCard(db, userId, many)).rejects.toThrow();
    expect(cardLimitProblem(huge)).toBe(`The summary can be up to ${FRIEND_CARD_LIMITS.summary} characters.`);
    expect(cardLimitProblem(many)).toMatch(/up to 30 things/);
    expect(cardLimitProblem({ ...card, notInto: ["y".repeat(FRIEND_CARD_LIMITS.notIntoItem + 1)] })).toMatch(/up to 120 characters/);
    expect(cardLimitProblem(card)).toBeNull();
    // Drafts and cards stored before the limits go through the original schema.
    expect((await getOwnCard(db, userId))?.card.summary).toHaveLength(FRIEND_CARD_LIMITS.summary + 1);
  });
});

describe("onboarding store", () => {
  it("moves through interview, card and done", async () => {
    const { db, userId } = await setup();
    expect(await getOnboardingStage(db, userId)).toBe("interview");

    await saveDraftCard(db, userId, card);
    expect(await getOnboardingStage(db, userId)).toBe("card");

    await approveCard(db, userId, card);
    expect(await getOnboardingStage(db, userId)).toBe("done");
  });

  it("appends interview turns without rewriting earlier ones", async () => {
    const { db, userId } = await setup();
    await appendTurns(db, userId, [
      { role: "user", content: "kickoff" },
      { role: "assistant", content: [{ type: "text", text: "Hi! Where do you live?" }] },
    ]);
    await appendTurns(db, userId, [
      { role: "user", content: "Oakland" },
      { role: "assistant", content: [{ type: "text", text: "Nice. What music do you like?" }] },
    ]);
    const messages = await getConversation(db, userId);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(messages[0].content).toBe("kickoff");
  });

  it("saves the private profile and the city from the interview", async () => {
    const { db, userId } = await setup();
    await saveFullProfile(db, userId, profile);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(user.city).toBe("Oakland, CA");
  });

  it("reads a profile saved before the rename, mapping enthusiasm to level", async () => {
    const { db, userId } = await setup();
    const { interests, ...rest } = profile;
    const old = { ...rest, interests: interests.map(({ level, ...i }) => ({ ...i, enthusiasm: level })) };
    await db.insert(schema.fullProfiles).values({ userId, profile: old as unknown as FullProfile });
    const read = await getFullProfile(db, userId);
    expect(read?.interests).toEqual([{ category: "music", likes: ["EDM"], specifics: ["Fred again.."], level: "high" }]);
  });

  it("keeps level on profiles saved after the rename", async () => {
    const { db, userId } = await setup();
    await saveFullProfile(db, userId, profile);
    expect((await getFullProfile(db, userId))?.interests[0].level).toBe("high");
  });

  it("still builds the onboarding structured-output format", () => {
    expect(() => betaZodOutputFormat(FullProfileSchema)).not.toThrow();
  });

  it("puts a regenerated card back into review", async () => {
    const { db, userId } = await setup();
    await saveDraftCard(db, userId, card);
    await approveCard(db, userId, card);
    await saveDraftCard(db, userId, { ...card, summary: "New summary" });
    const own = await getOwnCard(db, userId);
    expect(own?.approvedAt).toBeNull();
    expect(own?.version).toBe(2);
  });

  it("refuses to approve when there is no draft", async () => {
    const { db, userId } = await setup();
    await expect(approveCard(db, userId, card)).rejects.toThrow("No draft card");
  });

  it("rejects a malformed card", async () => {
    const { db, userId } = await setup();
    await saveDraftCard(db, userId, card);
    await expect(approveCard(db, userId, { summary: "missing everything else" })).rejects.toThrow();
  });
});
