import { eq, sql } from "drizzle-orm";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { schema, type Db } from "@/lib/db";
import { ApprovedFriendCardSchema, FriendCardSchema, type FriendCard, type FullProfile } from "./schemas";

export type OnboardingStage = "interview" | "card" | "done";

export async function getOnboardingStage(db: Db, userId: string): Promise<OnboardingStage> {
  const [card] = await db
    .select({ approvedAt: schema.friendCards.approvedAt })
    .from(schema.friendCards)
    .where(eq(schema.friendCards.userId, userId));
  if (card?.approvedAt) return "done";
  if (card) return "card";
  return "interview";
}

export async function getConversation(db: Db, userId: string): Promise<BetaMessageParam[]> {
  const [row] = await db
    .select({ messages: schema.onboardingConversations.messages })
    .from(schema.onboardingConversations)
    .where(eq(schema.onboardingConversations.userId, userId));
  return row?.messages ?? [];
}

// Append-only: earlier turns are never rewritten, which keeps Claude's thinking blocks valid.
export async function appendTurns(db: Db, userId: string, turns: BetaMessageParam[]) {
  const json = JSON.stringify(turns);
  await db
    .insert(schema.onboardingConversations)
    .values({ userId, messages: turns })
    .onConflictDoUpdate({
      target: schema.onboardingConversations.userId,
      set: {
        messages: sql`${schema.onboardingConversations.messages} || ${json}::jsonb`,
        updatedAt: sql`now()`,
      },
    });
}

export async function saveFullProfile(db: Db, userId: string, profile: FullProfile) {
  await db
    .insert(schema.fullProfiles)
    .values({ userId, profile })
    .onConflictDoUpdate({
      target: schema.fullProfiles.userId,
      set: { profile, updatedAt: sql`now()` },
    });
  await db.update(schema.users).set({ city: profile.basics.city }).where(eq(schema.users.id, userId));
}

export async function getFullProfile(db: Db, userId: string): Promise<FullProfile | null> {
  const [row] = await db
    .select({ profile: schema.fullProfiles.profile })
    .from(schema.fullProfiles)
    .where(eq(schema.fullProfiles.userId, userId));
  return row?.profile ? normalizeFullProfile(row.profile) : null;
}

// Profiles saved before 2026-12-06 call an interest's strength `enthusiasm`; it's `level` now.
// Stored jsonb is never rewritten, so every read maps the old name. Without this an old
// profile's interests would all read as level `undefined` (never "low").
export function normalizeFullProfile(raw: unknown): FullProfile {
  type Interest = FullProfile["interests"][number];
  type StoredInterest = Omit<Interest, "level"> & { level?: Interest["level"]; enthusiasm?: Interest["level"] };
  const profile = raw as Omit<FullProfile, "interests"> & { interests?: StoredInterest[] };
  if (!Array.isArray(profile.interests)) return profile as FullProfile;
  return {
    ...profile,
    interests: profile.interests.map(({ enthusiasm, ...interest }) => ({
      ...interest,
      level: (interest.level ?? enthusiasm) as Interest["level"],
    })),
  };
}

// A new draft replaces the old card and waits for approval before friends can see it.
export async function saveDraftCard(db: Db, userId: string, card: FriendCard) {
  const clean = FriendCardSchema.parse(card);
  await db
    .insert(schema.friendCards)
    .values({ userId, card: clean, approvedAt: null })
    .onConflictDoUpdate({
      target: schema.friendCards.userId,
      set: { card: clean, approvedAt: null, version: sql`${schema.friendCards.version} + 1` },
    });
}

export async function getOwnCard(db: Db, userId: string) {
  const [row] = await db.select().from(schema.friendCards).where(eq(schema.friendCards.userId, userId));
  if (!row) return null;
  return { card: row.card as FriendCard, approvedAt: row.approvedAt, version: row.version };
}

// `input` is untrusted (it comes from the approval form), so it is re-validated here.
export async function approveCard(db: Db, userId: string, input: unknown) {
  const card = ApprovedFriendCardSchema.parse(input);
  const updated = await db
    .update(schema.friendCards)
    .set({ card, approvedAt: sql`now()` })
    .where(eq(schema.friendCards.userId, userId))
    .returning({ userId: schema.friendCards.userId });
  if (updated.length === 0) throw new Error("No draft card to approve");
  return card;
}
