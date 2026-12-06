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
    dot: "bg-friend-mint",
    chip: "bg-friend-mint text-ink",
    card: "border border-friend-mint bg-friend-mint-tint",
  },
  suggested: {
    label: "Suggested",
    dot: "border border-friend-lilac bg-friend-lilac-tint",
    chip: "border border-dashed border-friend-lilac bg-friend-lilac-tint text-ink",
    card: "border border-dashed border-friend-lilac bg-friend-lilac-tint",
  },
};
