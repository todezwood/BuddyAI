const DEFAULT_TZ = "America/Los_Angeles";

// "Sat, Dec 19, 9:00 PM" in the event's own time zone.
export function formatWhen(iso: string, timeZone: string | null) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? DEFAULT_TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

// "Saturday, December 19" — a day heading.
export function formatDay(iso: string, timeZone: string | null) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? DEFAULT_TZ,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(iso));
}

// "9:00 PM"
export function formatTime(iso: string, timeZone: string | null) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? DEFAULT_TZ,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

// Stable per-day key in the event's time zone, for grouping.
export function dayKey(iso: string, timeZone: string | null) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone ?? DEFAULT_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export function formatPrice(cents: number | null) {
  if (cents === 0) return "Free";
  if (cents == null) return null;
  return `from $${(cents / 100).toFixed(0)}`;
}

export { SOURCE_NAMES } from "@/lib/events/types";

// "Saturday, December 19" for a "YYYY-MM-DD" calendar day (no time zone shift).
export function formatDayKey(dayKey: string) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

// "December 2026" for a "YYYY-MM" month.
export function formatMonthKey(monthKey: string) {
  const [y, m] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}
