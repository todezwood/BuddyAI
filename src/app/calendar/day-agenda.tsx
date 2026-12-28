import Link from "next/link";
import { localDayKey } from "@/lib/calendar/dates";
import type { CalendarItem } from "@/lib/calendar/merge";
import { formatDayKey, formatTime } from "../_components/format";
import { KIND_STYLES } from "./view";
import { BuddyAvatar } from "../_components/buddy-avatar";

function when(item: CalendarItem) {
  if (item.allDay || !item.start) return "All day";
  // Later days of a multi-day event: its start time belongs to an earlier day.
  if (localDayKey(item.start, item.timeZone) !== item.dayKey) {
    const endsToday = item.end && localDayKey(new Date(new Date(item.end).getTime() - 1), item.timeZone) === item.dayKey;
    return endsToday ? `Until ${formatTime(item.end!, item.timeZone)}` : "Continues";
  }
  return formatTime(item.start, item.timeZone);
}

export function DayAgenda({ day, items }: { day: string; items: CalendarItem[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-ink-muted">{formatDayKey(day)}</h2>
      {items.length === 0 ? (
        <div className="flex items-center gap-4 rounded-card bg-sunken p-4">
          <BuddyAvatar size={48} className="animate-blob-breathe" />
          <div>
            <p className="font-display-soft text-lg font-semibold">Nothing on this day.</p>
            <p className="text-sm text-ink-muted">
              <Link href="/chat" className="text-accent-deep underline underline-offset-2">
                Ask Buddy
              </Link>{" "}
              for ideas.
            </p>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <AgendaItem key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AgendaItem({ item }: { item: CalendarItem }) {
  const style = KIND_STYLES[item.kind];
  return (
    <li className={`flex gap-4 rounded-card p-4 ${style.card}`}>
      <p className="w-16 shrink-0 text-sm font-medium">{when(item)}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{item.title}</p>
          {item.kind === "suggested" ? <Tag className={style.chip}>Suggested</Tag> : null}
          {item.kind === "plan" ? <Tag className={style.chip}>Buddy plan</Tag> : null}
          {item.kind === "google" && item.badge ? <Tag className={style.chip}>{item.badge}</Tag> : null}
        </div>
        {item.location ? <p className="truncate text-sm text-ink-muted">{item.location}</p> : null}
        {item.detail ? <p className="text-sm">{item.detail}</p> : null}
        {item.url ? (
          <a href={item.url} target="_blank" rel="nofollow noreferrer" className="w-fit text-sm text-accent-deep underline underline-offset-2">
            {linkText(item)} ↗
          </a>
        ) : null}
      </div>
    </li>
  );
}

function linkText(item: CalendarItem) {
  if (item.kind === "suggested") return item.soldOut ? "Sales ended · View event" : "View event";
  if (item.jambase) return "View event";
  if (item.kind === "plan") return "Event page";
  return item.badge ? `Open on ${item.badge}` : "Open in Google Calendar";
}

function Tag({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs ${className}`}>{children}</span>;
}
