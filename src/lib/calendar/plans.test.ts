import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { getScheduledPlans } from "./plans";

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
  const [event] = await db
    .insert(schema.events)
    .values({
      source: "resident_advisor",
      externalId: "ra:1",
      title: "Warehouse night",
      url: "https://ra.co/events/1",
      startAt: new Date("2026-12-20T05:00:00Z"),
      venue: "The Midway",
    })
    .returning();

  async function plan(
    from: string,
    to: string,
    status: "scheduled" | "accepted",
    finalStart: Date | null,
    finalEnd: Date | null = null,
  ) {
    const [inv] = await db
      .insert(schema.invitations)
      .values({ eventId: event.id, fromUser: from, toUser: to, reason: "you both like techno", status })
      .returning();
    await db
      .insert(schema.negotiations)
      .values({ invitationId: inv.id, finalStart, finalEnd, calendarEventId: finalStart ? "gcal-1" : null });
    return inv.id;
  }

  return { db, alex: alex.id, jordan: jordan.id, sam: sam.id, plan };
}

const FROM = new Date("2026-12-01T00:00:00Z");
const TO = new Date("2027-01-01T00:00:00Z");

describe("getScheduledPlans", () => {
  it("shows a scheduled plan to both people, each with the other's name", async () => {
    const { db, alex, jordan, sam, plan } = await setup();
    await plan(alex, jordan, "scheduled", new Date("2026-12-20T05:00:00Z"));

    const forAlex = await getScheduledPlans(db, alex, FROM, TO);
    expect(forAlex).toEqual([
      expect.objectContaining({ title: "Warehouse night", friendName: "Jordan", calendarEventId: "gcal-1", venue: "The Midway" }),
    ]);
    expect((await getScheduledPlans(db, jordan, FROM, TO))[0].friendName).toBe("Alex");
    expect(await getScheduledPlans(db, sam, FROM, TO)).toEqual([]);
  });

  it("skips plans that aren't scheduled yet or fall outside the window", async () => {
    const { db, alex, jordan, plan } = await setup();
    await plan(alex, jordan, "accepted", null);
    await plan(alex, jordan, "scheduled", new Date("2027-02-01T05:00:00Z"));
    await plan(alex, jordan, "scheduled", new Date("2026-11-20T05:00:00Z"));
    await plan(alex, jordan, "scheduled", new Date("2026-11-20T05:00:00Z"), new Date("2026-11-30T05:00:00Z"));
    expect(await getScheduledPlans(db, alex, FROM, TO)).toEqual([]);
  });

  it("includes a plan that started before the window and is still running", async () => {
    const { db, alex, jordan, plan } = await setup();
    await plan(alex, jordan, "scheduled", new Date("2026-11-28T17:00:00Z"), new Date("2026-12-02T17:00:00Z"));
    expect(await getScheduledPlans(db, alex, FROM, TO)).toHaveLength(1);
  });
});
