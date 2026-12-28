import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isDayKey, isMonthKey, localDayKey, monthOf } from "@/lib/calendar/dates";
import { groupByDay } from "@/lib/calendar/merge";
import { getCalendarMonth, type CalendarWarning } from "@/lib/calendar/service";
import { db } from "@/lib/db";
import { AppShell, Loading } from "../_components/app-shell";
import { JamBaseCredit } from "../_components/jambase-credit";
import { DayAgenda } from "./day-agenda";
import { MonthGrid } from "./month-grid";
import { calendarHref, KIND_STYLES, type CalendarState } from "./view";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

export default function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AppShell title="Calendar">
      <Suspense fallback={<Loading />}>
        <CalendarView searchParams={searchParams} />
      </Suspense>
    </AppShell>
  );
}

// Which month and day are shown. The selected day stays inside the shown month: today when
// it's this month, otherwise the 1st.
function readState(params: Awaited<SearchParams>, today: string): CalendarState {
  const day = isDayKey(params.day) ? params.day : null;
  const month = isMonthKey(params.month) ? params.month : monthOf(day ?? today);
  const selected =
    day && monthOf(day) === month ? day : monthOf(today) === month ? today : `${month}-01`;
  return { month, day: selected, suggestions: params.suggested !== "0" };
}

const WARNINGS: Record<CalendarWarning, React.ReactNode> = {
  google_not_connected: (
    <>
      Google Calendar isn&apos;t connected, so your own events aren&apos;t here.{" "}
      <a href="/api/auth/google" className="text-accent-deep underline underline-offset-2">
        Connect Google Calendar
      </a>
    </>
  ),
  google_reconnect: (
    <>
      Google Calendar access expired.{" "}
      <a href="/api/auth/google" className="text-accent-deep underline underline-offset-2">
        Reconnect
      </a>{" "}
      to see your events.
    </>
  ),
  google_error: "Couldn't reach Google Calendar just now, so your own events are missing. Try again in a bit.",
  plans_error: "Couldn't load your Buddy plans just now. Try again in a bit.",
  shows_error: "Couldn't load event suggestions just now.",
};

async function CalendarView({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const user = await getCurrentUser();
  if (!user) redirect("/");

  const today = localDayKey(new Date());
  const state = readState(params, today);
  const { weeks, items, warnings, spotifyConnected } = await getCalendarMonth(db, user.id, {
    month: state.month,
    city: user.city,
    suggestions: state.suggestions,
  });
  const byDay = groupByDay(items);

  return (
    <>
      {warnings.map((w) => (
        <div key={w} className="rounded-card bg-sunken p-4 text-sm">
          {WARNINGS[w]}
        </div>
      ))}

      <MonthGrid state={state} weeks={weeks} byDay={byDay} today={today} />

      <div className="-mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
        <ul className="flex flex-wrap gap-3">
          {(["google", "plan", "suggested"] as const)
            .filter((k) => k !== "suggested" || state.suggestions)
            .map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${KIND_STYLES[k].dot}`} />
                {KIND_STYLES[k].label}
              </li>
            ))}
        </ul>
        <Link href={calendarHref({ ...state, suggestions: !state.suggestions })} className="text-accent-deep underline underline-offset-2">
          {state.suggestions ? "Hide suggestions" : "Show suggestions"}
        </Link>
      </div>

      <DayAgenda day={state.day} items={byDay.get(state.day) ?? []} />

      {state.suggestions && !spotifyConnected ? (
        <div className="rounded-card bg-sunken p-4 text-sm">
          <Link href="/profile" className="text-accent-deep underline underline-offset-2">
            Connect Spotify
          </Link>{" "}
          and Buddy suggests shows by the artists you listen to.
        </div>
      ) : null}
      <p className="text-sm text-ink-muted">
        Plans your Buddy agrees with friends show up here once both agents settle on a time.
      </p>
      {items.some((i) => i.jambase) ? <JamBaseCredit /> : null}
    </>
  );
}
