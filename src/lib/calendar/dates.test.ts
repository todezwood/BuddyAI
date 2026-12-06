import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysBetween, isDayKey, isMonthKey, localDayKey, monthGrid, utcWindow } from "./dates";

describe("calendar dates", () => {
  it("pads December 2026 (starts Tuesday, ends Thursday) to whole Sunday-first weeks", () => {
    const weeks = monthGrid("2026-12");
    expect(weeks).toHaveLength(5);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0][0]).toBe("2026-11-29");
    expect(weeks[0][2]).toBe("2026-12-01");
    expect(weeks.at(-1)!.at(-1)).toBe("2027-01-02");
  });

  it("gives February 2026, which starts on Sunday and has 28 days, exactly 4 weeks", () => {
    const weeks = monthGrid("2026-02");
    expect(weeks).toHaveLength(4);
    expect(weeks[0][0]).toBe("2026-02-01");
    expect(weeks[3][6]).toBe("2026-02-28");
  });

  it("does month and day arithmetic across year boundaries", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("validates URL keys, including days that don't exist", () => {
    expect(isMonthKey("2026-12")).toBe(true);
    expect(isMonthKey("2026-13")).toBe(false);
    expect(isMonthKey("9999-12")).toBe(false);
    expect(isDayKey("9999-12-31")).toBe(false);
    expect(monthGrid("2999-12").at(-1)!.at(-1)).toBe("3000-01-04");
    expect(isMonthKey(["2026-12"])).toBe(false);
    expect(isDayKey("2026-12-19")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("12/19/2026")).toBe(false);
  });

  it("buckets a late-evening Pacific time on its local day, not the UTC day", () => {
    // 9pm PST on Dec 19 is 05:00 UTC on Dec 20.
    expect(localDayKey("2026-12-20T05:00:00Z", "America/Los_Angeles")).toBe("2026-12-19");
  });

  it("pads the fetch window a day on each side", () => {
    const { timeMin, timeMax } = utcWindow("2026-11-29", "2027-01-02");
    expect(timeMin.toISOString()).toBe("2026-11-28T00:00:00.000Z");
    expect(timeMax.toISOString()).toBe("2027-01-04T00:00:00.000Z");
  });
});
