import type { CalendarItem } from "@/lib/calendar/merge";

// What the Calendar URL holds: ?month=YYYY-MM&day=YYYY-MM-DD&suggested=0
export type CalendarState = { month: string; day: string; suggestions: boolean };

export function calendarHref({ month, day, suggestions }: Partial<CalendarState> & { suggestions: boolean }) {
  const params = new URLSearchParams();
  if (month) params.set("month", month);
  if (day) params.set("day", day);
  if (!suggestions) params.set("suggested", "0");
  const query = params.toString();
  return `/calendar${query ? `?${query}` : ""}`;
}

export const KIND_STYLES: Record<CalendarItem["kind"], { dot: string; chip: string; card: string; label: string }> = {
  google: {
    label: "Google Calendar",
    dot: "bg-neutral-500 dark:bg-neutral-400",
    chip: "bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-100",
    card: "border border-neutral-200 dark:border-neutral-800",
  },
  plan: {
    label: "Buddy plan",
    dot: "bg-emerald-500",
    chip: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
    card: "border border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/40",
  },
  suggested: {
    label: "Suggested",
    dot: "border border-violet-500 bg-transparent",
    chip: "border border-dashed border-violet-400 text-violet-800 dark:text-violet-200",
    card: "border border-dashed border-violet-400 dark:border-violet-700",
  },
};
