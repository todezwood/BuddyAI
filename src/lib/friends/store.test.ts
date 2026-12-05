import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import type { FriendCard } from "@/lib/profile/schemas";
import { approveCard, saveDraftCard, saveFullProfile } from "@/lib/profile/store";
import { acceptFriend, getFriendCards, listConnections, removeConnection, requestFriend } from "./store";

const card: FriendCard = {
  summary: "Into EDM and ramen.",
  interests: [{ category: "music", tag: "EDM concerts", level: "high" }],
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
  return { db, alex: alex.id, jordan: jordan.id, sam: sam.id };
}

describe("friend requests", () => {
  it("sends a request that only the recipient can accept", async () => {
    const { db, alex, jordan } = await setup();
    expect(await requestFriend(db, alex, "Jordan@Example.com ")).toEqual({ kind: "sent", name: "Jordan" });

    expect(await acceptFriend(db, alex, jordan)).toBe(false);
    expect((await listConnections(db, alex)).outgoing.map((p) => p.name)).toEqual(["Jordan"]);
    expect((await listConnections(db, jordan)).incoming.map((p) => p.name)).toEqual(["Alex"]);

    expect(await acceptFriend(db, jordan, alex)).toBe(true);
    expect((await listConnections(db, alex)).friends.map((p) => p.name)).toEqual(["Jordan"]);
  });

  it("treats asking someone who already asked you as accepting", async () => {
    const { db, alex, jordan } = await setup();
    await requestFriend(db, alex, "jordan@example.com");
    expect(await requestFriend(db, jordan, "alex@example.com")).toEqual({ kind: "accepted", name: "Alex" });
    expect(await requestFriend(db, alex, "jordan@example.com")).toEqual({ kind: "already_friends", name: "Jordan" });
  });

  it("handles unknown emails, yourself and repeat requests", async () => {
    const { db, alex } = await setup();
    expect(await requestFriend(db, alex, "nobody@example.com")).toEqual({ kind: "not_on_buddy" });
    expect(await requestFriend(db, alex, "alex@example.com")).toEqual({ kind: "self" });
    await requestFriend(db, alex, "jordan@example.com");
    expect(await requestFriend(db, alex, "jordan@example.com")).toEqual({ kind: "already_requested", name: "Jordan" });
  });

  it("removes a friendship", async () => {
    const { db, alex, jordan } = await setup();
    await requestFriend(db, alex, "jordan@example.com");
    await acceptFriend(db, jordan, alex);
    await removeConnection(db, alex, jordan);
    expect((await listConnections(db, jordan)).friends).toEqual([]);
  });
});

describe("what an agent can see about other people", () => {
  it("returns only approved Friend Cards of accepted friends, never Full Profiles", async () => {
    const { db, alex, jordan, sam } = await setup();
    for (const id of [jordan, sam]) {
      await saveFullProfile(db, id, {
        basics: {
          city: "San Francisco, CA",
          neighborhood: "Mission",
          budgetPerEventUsd: 40,
          maxTravelMinutes: null,
          preferredGroupSize: null,
          weeknights: true,
          weekends: true,
          availabilityNotes: null,
        },
        interests: [],
        travelWishlist: [],
        dietary: [],
        dislikes: [],
        hardNos: [],
        keepPrivate: [],
        notes: null,
      });
      await saveDraftCard(db, id, card);
      await approveCard(db, id, card);
    }

    // Sam is only a pending request, so Alex's agent can't see Sam's card yet.
    await requestFriend(db, alex, "jordan@example.com");
    await acceptFriend(db, jordan, alex);
    await requestFriend(db, alex, "sam@example.com");

    const cards = await getFriendCards(db, alex);
    expect(cards.map((c) => c.name)).toEqual(["Jordan"]);
    expect(JSON.stringify(cards)).not.toContain("budgetPerEventUsd");
    expect(JSON.stringify(cards)).not.toContain("Mission");
  });

  it("hides a friend's card until they approve it", async () => {
    const { db, alex, jordan } = await setup();
    await requestFriend(db, alex, "jordan@example.com");
    await acceptFriend(db, jordan, alex);
    await saveDraftCard(db, jordan, card);
    expect(await getFriendCards(db, alex)).toEqual([]);
  });
});
