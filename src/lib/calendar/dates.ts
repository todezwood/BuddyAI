// Calendar day math. Days are "YYYY-MM-DD" keys in the user's time zone, and months are
// "YYYY-MM". Pure calendar arithmetic runs in UTC so the host's own time zone never leaks in.

export const DEFAULT_TZ = "America/Los_Angeles";
const DAY_MS = 24 * 60 * 60 * 1000;

// Years 1970–2999 only: the URL decides the month, and years near 9999 would roll over into
// "+010000" ISO strings that the key math can't read.
const MONTH_RE = /^(19[7-9]\d|2\d{3})-(0[1-9]|1[0-2])$/;
const DAY_RE = /^(19[7-9]\d|2\d{3})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isMonthKey(value: unknown): value is string {
  return typeof value === "string" && MONTH_RE.test(value);
}

export function isDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  // Reject days that don't exist, like 2026-02-30.
  return toUtcDate(value).toISOString().slice(0, 10) === value;
}

// The local calendar day an instant falls on.
export function localDayKey(instant: string | Date, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

export function monthOf(dayKey: string): string {
  return dayKey.slice(0, 7);
}

function toUtcDate(dayKey: string) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtcDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(dayKey: string, days: number): string {
  return fromUtcDate(new Date(toUtcDate(dayKey).getTime() + days * DAY_MS));
}

export function addMonths(monthKey: string, months: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  return fromUtcDate(date).slice(0, 7);
}

// 0 = Sunday.
export function weekday(dayKey: string): number {
  return toUtcDate(dayKey).getUTCDay();
}

// Whole weeks (Sunday first) covering the month, padded with days from the months around it.
export function monthGrid(monthKey: string): string[][] {
  const first = `${monthKey}-01`;
  const last = addDays(`${addMonths(monthKey, 1)}-01`, -1);
  let day = addDays(first, -weekday(first));
  const end = addDays(last, 6 - weekday(last));
  const weeks: string[][] = [];
  while (day <= end) {
    const week: string[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(day);
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

// Every day from `from` through `to`, inclusive.
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

// A UTC window wide enough to cover these local days in any time zone (offsets reach ±14h).
// Callers keep only items whose local day falls inside the grid.
export function utcWindow(firstDay: string, lastDay: string) {
  return {
    timeMin: new Date(toUtcDate(firstDay).getTime() - DAY_MS),
    timeMax: new Date(toUtcDate(lastDay).getTime() + 2 * DAY_MS),
  };
}
