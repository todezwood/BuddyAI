import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { judgeAvailability } from "./calendar";
import { claim, complete, enqueue, fail } from "./queue";
import { award, generateCandidates, localDayKey, nextRound, scoreSlots, zonedTime } from "./slots";

const slot = (day: string, hour = 19) => {
  const start = zonedTime(day, hour);
  return { start: start.toISOString(), end: new Date(start.getTime() + 2 * 3600_000).toISOString() };
};

describe("slots", () => {
  it("builds local times across DST", () => {
    expect(zonedTime("2026-12-10", 19).toISOString()).toBe("2026-12-11T03:00:00.000Z"); // PST
    expect(zonedTime("2026-07-10", 19).toISOString()).toBe("2026-07-11T02:00:00.000Z"); // PDT
    expect(localDayKey(new Date("2026-12-11T03:00:00Z"))).toBe("2026-12-10");
  });

  it("generates one slot per allowed day, skipping the next two hours and closed day kinds", () => {
    const now = new Date("2026-12-07T18:00:00Z"); // Mon 10am PT
    const all = generateCandidates({
      windowStart: now,
      windowEnd: new Date("2026-12-14T07:59:00Z"),
      startHour: 19,
      durationMinutes: 120,
      now,
      weeknights: true,
      weekends: false,
    });
    // Mon–Thu are weeknights; Fri evening, Sat and Sun count as weekend.
    expect(all.map((s) => localDayKey(new Date(s.start)))).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  });

  it("spreads rounds and never repeats a tried slot", () => {
    const all = Array.from({ length: 9 }, (_, i) => slot(`2026-12-${String(10 + i).padStart(2, "0")}`));
    const first = nextRound(all, []);
    expect(first).toHaveLength(5);
    expect(first[0]).toEqual(all[0]);
    expect(first.at(-1)).toEqual(all[8]);
    const second = nextRound(all, first);
    expect(second).toHaveLength(4);
    expect(second.some((s) => first.includes(s))).toBe(false);
  });

  it("awards the same slot whatever order candidates arrive in", () => {
    const [thu, fri, sat] = [slot("2026-12-10"), slot("2026-12-11"), slot("2026-12-12")];
    const bids = [
      { userId: "j", slots: [{ ...thu, pref: "ok" as const }, { ...fri, pref: "great" as const }, { ...sat, pref: "no" as const }] },
      { userId: "s", slots: [{ ...thu, pref: "ok" as const }, { ...fri, pref: "only_if_needed" as const }, { ...sat, pref: "great" as const }] },
    ];
    const a = award(scoreSlots([thu, fri, sat], bids), 1);
    const b = award(scoreSlots([sat, fri, thu], bids), 1);
    // Thu and Fri both get two people; Fri scores 4 vs Thu 4 → tie → earliest (Thu).
    expect(a?.slot).toEqual(thu);
    expect(b?.slot).toEqual(thu);
    expect(a?.attendees).toEqual(["j", "s"]);
    expect(award(scoreSlots([sat], [bids[0]]), 1)).toBeNull();
  });
});

describe("calendar fit", () => {
  const sat = slot("2026-12-12");
  const thu = slot("2026-12-10");

  it("catches an all-day vacation marked free that free/busy misses", () => {
    const result = judgeAvailability([sat, thu], {
      busy: [],
      events: [{ summary: "Tahoe trip", transparency: "transparent", start: { date: "2026-12-12" }, end: { date: "2026-12-13" } }],
    });
    expect(result.slots.map((s) => s.verdict)).toEqual(["away", "free"]);
  });

  it("treats out-of-office, multi-day blocks and busy buffers correctly", () => {
    const thuStart = new Date(thu.start);
    const result = judgeAvailability([sat, thu], {
      busy: [{ start: new Date(thuStart.getTime() - 60 * 60_000).toISOString(), end: new Date(thuStart.getTime() - 10 * 60_000).toISOString() }],
      events: [{ summary: "Family", eventType: "outOfOffice", start: { dateTime: sat.start }, end: { dateTime: sat.end } }],
    });
    expect(result.slots.map((s) => s.verdict)).toEqual(["away", "busy"]);

    const multi = judgeAvailability([thu], { busy: [], events: [{ summary: "Parents visiting", start: { date: "2026-12-09" }, end: { date: "2026-12-12" } }] });
    expect(multi.slots[0].verdict).toBe("away");
  });

  it("keeps ambiguous all-day items as private notes and handles no calendar", () => {
    const result = judgeAvailability([thu], { busy: [], events: [{ summary: "Mom's birthday", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } }] });
    expect(result.slots[0].verdict).toBe("free");
    expect(result.notes).toEqual(["All day on 2026-12-10: Mom's birthday"]);
    expect(judgeAvailability([thu], null).slots[0].verdict).toBe("unknown");
  });
});

describe("queue", () => {
  it("claims ready tasks once, merges queued duplicates, and still queues after a run starts", async () => {
    const db = await createTestDb();
    const now = new Date("2020-01-01T00:00:00Z");
    await enqueue(db, { kind: "tally", dedupeKey: "tally:p1" });
    await enqueue(db, { kind: "tally", dedupeKey: "tally:p1" });
    expect(await db.select().from(schema.agentTasks)).toHaveLength(1);

    const first = await claim(db, now);
    expect(first?.kind).toBe("tally");
    expect(await claim(db, now)).toBeNull();

    // A reply arriving after the tally started must still wake a later tally.
    await enqueue(db, { kind: "tally", dedupeKey: "tally:p1" });
    await complete(db, first!.id);
    const second = await claim(db, now);
    expect(second?.id).not.toBe(first!.id);
  });

  it("waits for run_after, retries with backoff, recovers stale locks and gives up", async () => {
    const db = await createTestDb();
    const now = new Date("2026-12-10T00:00:00Z");
    await enqueue(db, { kind: "bid", dedupeKey: "later", runAfter: new Date(now.getTime() + 60_000) });
    expect(await claim(db, now)).toBeNull();
    const task = await claim(db, new Date(now.getTime() + 61_000));
    expect(task?.attempts).toBe(1);

    // The run "crashed": after the lock expires, someone else picks it up.
    const stale = await claim(db, new Date(now.getTime() + 10 * 60_000));
    expect(stale?.id).toBe(task!.id);
    expect(stale?.attempts).toBe(2);

    expect(await fail(db, stale!, new Error("boom"), now)).toBe(false);
    const third = await claim(db, new Date(now.getTime() + 60 * 60_000));
    expect(third?.attempts).toBe(3);
    expect(await fail(db, third!, new Error("boom"), now)).toBe(true);
    const [row] = await db.select().from(schema.agentTasks);
    expect(row.status).toBe("failed");
  });
});
