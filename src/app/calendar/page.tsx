import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { ConcertMatch } from "@/lib/music/match";
import { findShowsForUser } from "@/lib/music/service";
import { getSpotifyConnection } from "@/lib/music/store";
import { AppShell, Loading, primaryButton } from "../_components/app-shell";
import { dayKey, formatDay, formatPrice, formatTime, SOURCE_NAMES } from "../_components/format";

export default function CalendarPage() {
  return (
    <AppShell title="Calendar">
      <Suspense fallback={<Loading />}>
        <Upcoming />
      </Suspense>
    </AppShell>
  );
}

async function Upcoming() {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  if (!(await getSpotifyConnection(db, user.id))) {
    return (
      <section className="flex flex-col gap-4 rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
        <p>
          Connect Spotify and your Buddy fills this calendar with shows in {user.city} by the artists
          you actually listen to.
        </p>
        <a href="/api/auth/spotify" className={primaryButton}>
          Connect Spotify
        </a>
        <PlansNote />
      </section>
    );
  }

  const { matches } = await findShowsForUser(db, user.id, user.city);
  if (!matches.length) {
    return (
      <section className="flex flex-col gap-3">
        <p className="text-neutral-600 dark:text-neutral-400">
          None of your artists have a show in {user.city} in the next few weeks. Buddy checks again
          every day.
        </p>
        <PlansNote />
      </section>
    );
  }

  const days = new Map<string, ConcertMatch[]>();
  for (const m of [...matches].sort((a, b) => a.event.startAt.localeCompare(b.event.startAt))) {
    const key = dayKey(m.event.startAt, m.event.timezone);
    days.set(key, [...(days.get(key) ?? []), m]);
  }

  return (
    <>
      <p className="text-sm text-neutral-500">Shows in {user.city} by artists you listen to.</p>
      <ol className="flex flex-col gap-6">
        {[...days.values()].map((dayMatches) => (
          <li key={dayKey(dayMatches[0].event.startAt, dayMatches[0].event.timezone)} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium text-neutral-500">
              {formatDay(dayMatches[0].event.startAt, dayMatches[0].event.timezone)}
            </h2>
            <ul className="flex flex-col gap-2">
              {dayMatches.map(({ event, matchedArtists }) => (
                <li
                  key={event.externalId}
                  className="flex gap-4 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800"
                >
                  <p className="w-16 shrink-0 text-sm font-medium">{formatTime(event.startAt, event.timezone)}</p>
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-medium">{event.title}</p>
                    <p className="text-sm text-neutral-500">
                      {[event.venue, formatPrice(event.priceCents)].filter(Boolean).join(" · ")}
                    </p>
                    <p className="text-sm">
                      You listen to <strong>{matchedArtists.map((a) => a.name).join(", ")}</strong>
                    </p>
                    <a href={event.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline">
                      Tickets on {SOURCE_NAMES[event.source] ?? event.source} ↗
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      <PlansNote />
    </>
  );
}

function PlansNote() {
  return (
    <p className="text-sm text-neutral-500">
      Plans you make with friends will show up here once your agents agree on a time.
    </p>
  );
}
