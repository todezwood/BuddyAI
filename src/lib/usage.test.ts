import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { DAILY_LIMITS, takeQuota } from "./usage";

async function setup() {
  const db = await createTestDb();
  const [user] = await db.insert(schema.users).values({ email: `u${Math.random()}@example.com`, name: "U" }).returning();
  return { db, userId: user.id };
}

describe("takeQuota", () => {
  it("allows a burst up to the per-minute limit, then asks to wait", async () => {
    const { db, userId } = await setup();
    const now = new Date("2026-12-05T12:00:00Z");
    for (let i = 0; i < 10; i++) expect(await takeQuota(db, userId, "chat", now)).toBeNull();
    expect(await takeQuota(db, userId, "chat", now)).toBe("burst");
    // A minute later it's fine again.
    expect(await takeQuota(db, userId, "chat", new Date(now.getTime() + 61_000))).toBeNull();
  });

  it("stops at the daily limit and starts over the next UTC day", async () => {
    const { db, userId } = await setup();
    const day = new Date("2026-12-05T08:00:00Z");
    await db.insert(schema.usageCounters).values({ userId, kind: "onboarding", day: "2026-12-05", count: DAILY_LIMITS.onboarding });
    expect(await takeQuota(db, userId, "onboarding", day)).toBe("daily");
    // Chat has its own count.
    expect(await takeQuota(db, userId, "chat", day)).toBeNull();
    expect(await takeQuota(db, userId, "onboarding", new Date("2026-12-06T00:00:01Z"))).toBeNull();
  });
});
