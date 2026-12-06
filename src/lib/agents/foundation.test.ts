import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { judgeAvailability } from "./calendar";
import { claim, complete, enqueue, enqueueOnce, fail, findExhausted, markFailed, MAX_ATTEMPTS } from "./queue";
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

  it("offers a slot only when it starts more than two hours from now", () => {
    const opts = { windowEnd: new Date("2026-12-08T07:59:00Z"), startHour: 19, durationMinutes: 120, weeknights: true, weekends: true };
    // Mon 7pm PT is 2026-12-08T03:00Z.
    const exactly = new Date("2026-12-08T01:00:00Z"); // 5pm: exactly two hours before
    const under = new Date("2026-12-08T00:59:00Z"); // 4:59pm: a minute more than two hours
    expect(generateCandidates({ ...opts, windowStart: exactly, now: exactly })).toEqual([]);
    expect(generateCandidates({ ...opts, windowStart: under, now: under })).toHaveLength(1);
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

  it("reads all-day dates in the calendar's own zone and checks the whole slot", () => {
    // 10pm Friday in LA is already Saturday in New York, where the trip starts.
    const late = slot("2026-12-11", 22);
    const trip = { summary: "Vacation", transparency: "transparent" as const, start: { date: "2026-12-12" }, end: { date: "2026-12-14" } };
    expect(judgeAvailability([late], { busy: [], events: [trip], timeZone: "America/New_York" }).slots[0].verdict).toBe("away");
    expect(judgeAvailability([late], { busy: [], events: [trip], timeZone: "America/Los_Angeles" }).slots[0].verdict).toBe("free");
    // A slot running past midnight into the trip overlaps it; one ending as it starts doesn't.
    const lateLong = { start: zonedTime("2026-12-11", 23).toISOString(), end: zonedTime("2026-12-12", 1).toISOString() };
    expect(judgeAvailability([lateLong], { busy: [], events: [trip] }).slots[0].verdict).toBe("away");
    const endsAtMidnight = { start: zonedTime("2026-12-11", 22).toISOString(), end: zonedTime("2026-12-12", 0).toISOString() };
    expect(judgeAvailability([endsAtMidnight], { busy: [], events: [trip] }).slots[0].verdict).toBe("free");
    // A long trip blocks days far past its start.
    const long = { summary: "Sabbatical", start: { date: "2026-12-01" }, end: { date: "2027-03-01" } };
    expect(judgeAvailability([slot("2027-01-31")], { busy: [], events: [long] }).slots[0].verdict).toBe("away");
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
    expect(await complete(db, first!)).toBe(true);
    const second = await claim(db, now);
    expect(second).not.toBeNull();
    expect(second!.id).not.toBe(first!.id);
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

    // The first run's claim is no longer the current one: it can't finish or requeue the task.
    expect(await complete(db, task!)).toBe(false);
    expect(await fail(db, task!, new Error("late"), now)).toBe("lost");

    expect(await fail(db, stale!, new Error("boom"), now)).toBe("retry");
    const third = await claim(db, new Date(now.getTime() + 60 * 60_000));
    expect(third?.attempts).toBe(3);
    expect(await fail(db, third!, new Error("boom"), now)).toBe("gave_up");
    // Out of attempts: it stays running until the give-up step has run and marks it failed.
    expect((await db.select().from(schema.agentTasks))[0].status).toBe("running");
    expect(await markFailed(db, task!, "late")).toBe(false);
    expect(await markFailed(db, third!, "boom")).toBe(true);
    const [row] = await db.select().from(schema.agentTasks);
    expect(row.status).toBe("failed");
  });

  it("retires a failed task when an identical one is already queued to redo it", async () => {
    const db = await createTestDb();
    const now = new Date("2026-12-10T00:00:00Z");
    await enqueue(db, { kind: "tally", dedupeKey: "tally:x" });
    const running = await claim(db, now);
    await enqueue(db, { kind: "tally", dedupeKey: "tally:x" }); // a bid landed meanwhile
    expect(await fail(db, running!, new Error("boom"), now)).toBe("retry");
    const rows = await db.select().from(schema.agentTasks);
    expect(rows.find((r) => r.id === running!.id)?.status).toBe("done");
    expect(rows.filter((r) => r.status === "queued")).toHaveLength(1);
  });

  it("gives up on a task whose final attempt died without reporting back", async () => {
    const db = await createTestDb();
    const t0 = new Date("2026-12-10T00:00:00Z");
    await enqueue(db, { kind: "bid", dedupeKey: "crashy" });
    let at = t0;
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      expect((await claim(db, at))?.attempts).toBe(i);
      at = new Date(at.getTime() + 10 * 60_000); // each run dies; its lease expires
    }
    // Out of attempts: not claimed again, but reaped so the give-up step runs.
    expect(await claim(db, at)).toBeNull();
    const reaped = await findExhausted(db, at);
    expect(reaped.map((t) => t.dedupeKey)).toEqual(["crashy"]);
    // Still found until the give-up step has run and marked it failed.
    expect(await findExhausted(db, at)).toHaveLength(1);
    expect(await markFailed(db, reaped[0], "lease expired")).toBe(true);
    expect(await findExhausted(db, at)).toEqual([]);
  });

  it("queues a scout once per key, even after the first one finished", async () => {
    const db = await createTestDb();
    const now = new Date("2026-12-10T00:00:00Z");
    expect(await enqueueOnce(db, { kind: "scout", dedupeKey: "scout:u:2026-12-10" })).toBe(true);
    const task = await claim(db, now);
    await complete(db, task!);
    expect(await enqueueOnce(db, { kind: "scout", dedupeKey: "scout:u:2026-12-10" })).toBe(false);
    expect(await db.select().from(schema.agentTasks)).toHaveLength(1);
  });
});
