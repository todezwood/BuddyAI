import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, schema } from "./index";

describe("database schema", () => {
  it("applies migrations and stores users, profiles, cards and connections", async () => {
    const db = await createTestDb();

    const [alex, jordan] = await db
      .insert(schema.users)
      .values([
        { email: "alex@example.com", name: "Alex" },
        { email: "jordan@example.com", name: "Jordan" },
      ])
      .returning();

    await db.insert(schema.fullProfiles).values({
      userId: alex.id,
      profile: { music: { genres: ["EDM"] }, budget: { perEventUsd: 80 } },
    });
    await db.insert(schema.friendCards).values({
      userId: alex.id,
      card: { summary: "EDM head", interests: [{ category: "music", tag: "EDM", level: "high" }] },
    });
    await db.insert(schema.connections).values({ userA: alex.id, userB: jordan.id, status: "accepted", requestedBy: alex.id });

    const cards = await db.select().from(schema.friendCards).where(eq(schema.friendCards.userId, alex.id));
    expect(cards).toHaveLength(1);
    expect(cards[0].version).toBe(1);

    const [conn] = await db.select().from(schema.connections);
    expect(conn.status).toBe("accepted");
  });

  it("rejects duplicate emails", async () => {
    const db = await createTestDb();
    await db.insert(schema.users).values({ email: "a@example.com", name: "A" });
    await expect(db.insert(schema.users).values({ email: "a@example.com", name: "A2" })).rejects.toThrow();
  });
});
