import Link from "next/link";
import { addMonths, monthOf } from "@/lib/calendar/dates";
import type { CalendarItem } from "@/lib/calendar/merge";
import { formatMonthKey } from "../_components/format";
import { calendarHref, KIND_STYLES, type CalendarState } from "./view";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const KINDS = ["plan", "google", "suggested"] as const;

// Month view. Every cell is a link, so the grid needs no client JavaScript. Wide screens
// show the first event titles in each cell; phones show one dot per kind of item.
export function MonthGrid({
  state,
  weeks,
  byDay,
  today,
}: {
  state: CalendarState;
  weeks: string[][];
  byDay: Map<string, CalendarItem[]>;
  today: string;
}) {
  const { month, day: selected, suggestions } = state;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-medium">{formatMonthKey(month)}</h2>
        <nav className="flex items-center gap-1 text-sm">
          <Link
            href={calendarHref({ month: addMonths(month, -1), suggestions })}
            aria-label="Previous month"
            className="rounded-full px-3 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-900"
          >
            ‹
          </Link>
          <Link
            href={calendarHref({ suggestions })}
            className="rounded-full px-3 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-900"
          >
            Today
          </Link>
          <Link
            href={calendarHref({ month: addMonths(month, 1), suggestions })}
            aria-label="Next month"
            className="rounded-full px-3 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-900"
          >
            ›
          </Link>
        </nav>
      </div>

      <div className="grid grid-cols-7 overflow-hidden rounded-2xl border border-neutral-200 dark:border-neutral-800">
        {WEEKDAYS.map((name) => (
          <div
            key={name}
            className="border-b border-neutral-200 py-2 text-center text-xs font-medium text-neutral-500 dark:border-neutral-800"
          >
            {name}
          </div>
        ))}
        {weeks.flat().map((day) => {
          const items = byDay.get(day) ?? [];
          const inMonth = monthOf(day) === month;
          const isSelected = day === selected;
          const isToday = day === today;
          const kinds = KINDS.filter((k) => items.some((i) => i.kind === k));
          return (
            <Link
              key={day}
              href={calendarHref({ month: monthOf(day), day, suggestions })}
              aria-current={isSelected ? "date" : undefined}
              aria-label={`${day}${items.length ? `, ${items.length} item${items.length > 1 ? "s" : ""}` : ""}`}
              className={`flex min-h-16 flex-col gap-1 border-b border-r border-neutral-100 p-1 sm:min-h-24 [&:nth-child(7n)]:border-r-0 dark:border-neutral-900 ${
                isSelected ? "bg-neutral-100 dark:bg-neutral-900" : "hover:bg-neutral-50 dark:hover:bg-neutral-900/60"
              } ${inMonth ? "" : "text-neutral-400 dark:text-neutral-600"}`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center self-center rounded-full text-xs sm:self-start ${
                  isToday ? "bg-neutral-900 font-semibold text-white dark:bg-white dark:text-neutral-900" : ""
                }`}
              >
                {Number(day.slice(8))}
              </span>
              {/* Phones: one dot per kind */}
              <span className="flex justify-center gap-1 sm:hidden">
                {kinds.map((k) => (
                  <span key={k} className={`h-1.5 w-1.5 rounded-full ${KIND_STYLES[k].dot}`} />
                ))}
              </span>
              {/* Wider screens: the first two titles */}
              <span className="hidden flex-col gap-0.5 sm:flex">
                {items.slice(0, 2).map((item) => (
                  <span key={item.id} className={`truncate rounded px-1 text-[11px] leading-4 ${KIND_STYLES[item.kind].chip}`}>
                    {item.title}
                  </span>
                ))}
                {items.length > 2 ? (
                  <span className="px-1 text-[11px] leading-4 text-neutral-500">+{items.length - 2} more</span>
                ) : null}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
