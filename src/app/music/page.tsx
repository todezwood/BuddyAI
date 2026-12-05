import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { SourceOutcome } from "@/lib/events/ingest";
import { findShowsForUser, loadMusicTaste } from "@/lib/music/service";
import type { TasteArtist } from "@/lib/music/taste";
import { disconnectSpotify, refreshSpotify } from "./actions";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const NOTICES: Record<string, string> = {
  denied: "Spotify wasn't connected. You can try again any time.",
  invalid_state: "That Spotify sign-in expired. Please try again.",
  not_allowlisted:
    "Buddy's Spotify app is in development mode, so each Spotify account has to be added to its allowlist first. Ask the Buddy owner to add your Spotify email, then try again.",
  error: "Something went wrong talking to Spotify. Please try again.",
};

const button =
  "w-fit rounded-full bg-neutral-900 px-5 py-2 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200";

export default function MusicPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-10">
      <header className="flex flex-col gap-2">
        <Link href="/" className="text-sm text-neutral-500 underline">
          ← Home
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">Shows for you</h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          Connect Spotify and your Buddy looks for upcoming shows by the artists you actually listen
          to, on Resident Advisor and Ticketmaster. Your listening stays private to your agent.
        </p>
      </header>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Music searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Music({ searchParams }: { searchParams: SearchParams }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const status = (await searchParams).spotify;
  const notice = typeof status === "string" ? NOTICES[status] : undefined;

  let state: Awaited<ReturnType<typeof loadMusicTaste>>;
  try {
    state = await loadMusicTaste(db, user.id);
  } catch (error) {
    // Connected, but Spotify failed and there's no earlier snapshot to fall back on.
    console.error("Loading Spotify artists failed", error);
    return (
      <section className="flex flex-col gap-4">
        <Notice text={NOTICES.error} />
        <div className="flex gap-4">
          <form action={refreshSpotify}>
            <button className={button}>Try again</button>
          </form>
          <DisconnectButton />
        </div>
      </section>
    );
  }

  if (state.status === "not_connected" || state.status === "reconnect") {
    return (
      <section className="flex flex-col gap-4">
        {notice ? <Notice text={notice} /> : null}
        {state.status === "reconnect" ? (
          <Notice text="Spotify access expired or was revoked. Connect again to keep finding shows." />
        ) : null}
        <a href="/api/auth/spotify" className={button}>
          Connect Spotify
        </a>
        <p className="text-sm text-neutral-500">
          Buddy reads your top and followed artists only. It can&apos;t play, post or change anything
          on your Spotify.
        </p>
      </section>
    );
  }

  if (state.status === "not_allowlisted") {
    return (
      <section className="flex flex-col gap-4">
        <Notice text={NOTICES.not_allowlisted} />
        <DisconnectButton />
      </section>
    );
  }

  return (
    <>
      {notice ? <Notice text={notice} /> : null}
      <TopArtists artists={state.taste.artists} />
      <Suspense fallback={<p className="text-neutral-500">Looking for shows in {user.city}…</p>}>
        <Shows userId={user.id} city={user.city} />
      </Suspense>
    </>
  );
}

function TopArtists({ artists }: { artists: TasteArtist[] }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-medium">Your artists</h2>
        <div className="flex gap-3 text-sm">
          <form action={refreshSpotify}>
            <button className="text-neutral-500 underline">Refresh</button>
          </form>
          <DisconnectButton />
        </div>
      </div>
      {artists.length ? (
        <ul className="flex flex-wrap gap-2">
          {artists.slice(0, 30).map((a) => (
            <li
              key={a.spotifyId}
              className="flex items-center gap-2 rounded-full border border-neutral-300 py-1 pl-1 pr-3 text-sm dark:border-neutral-700"
            >
              {a.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.imageUrl} alt="" className="h-6 w-6 rounded-full object-cover" />
              ) : (
                <span className="h-6 w-6 rounded-full bg-neutral-200 dark:bg-neutral-800" />
              )}
              {a.name}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-neutral-500">
          Spotify didn&apos;t return any top or followed artists yet. Listen a bit more, then hit
          Refresh.
        </p>
      )}
    </section>
  );
}

const SOURCE_NAMES = { resident_advisor: "Resident Advisor", ticketmaster: "Ticketmaster" } as const;

function sourceNote(o: SourceOutcome): string | null {
  const name = SOURCE_NAMES[o.source];
  if (o.status === "blocked") return `${name} isn't answering Buddy right now, so its shows may be out of date.`;
  if (o.status === "error") return `Couldn't reach ${name} just now; showing what Buddy found earlier.`;
  if (o.status === "not_configured") return `${name} isn't set up yet (missing API key).`;
  if (o.status === "unsupported_city") return `${name} isn't covered for this city yet.`;
  return null;
}

async function Shows({ userId, city }: { userId: string; city: string }) {
  const { matches, sources } = await findShowsForUser(db, userId, city);
  const notes = sources.map(sourceNote).filter((n): n is string => n !== null);

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-medium">Upcoming in {city}</h2>
      {notes.map((n) => (
        <p key={n} className="text-sm text-neutral-500">
          {n}
        </p>
      ))}
      {matches.length === 0 ? (
        <p className="text-neutral-600 dark:text-neutral-400">
          None of your artists have a show here in the next few weeks. Buddy checks again daily.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {matches.slice(0, 25).map(({ event, matchedArtists }) => (
            <li
              key={event.externalId}
              className="flex gap-4 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800"
            >
              {event.coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={event.coverUrl} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
              ) : null}
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-medium">{event.title}</p>
                <p className="text-sm text-neutral-500">
                  {formatWhen(event.startAt, event.timezone)}
                  {event.venue ? ` · ${event.venue}` : ""}
                  {event.priceCents === 0 ? " · Free" : event.priceCents ? ` · from $${(event.priceCents / 100).toFixed(0)}` : ""}
                </p>
                <p className="text-sm">
                  Because you listen to <strong>{matchedArtists.map((a) => a.name).join(", ")}</strong>
                </p>
                <a href={event.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline">
                  {event.soldOut ? "Sales ended" : "Get tickets"} on {SOURCE_NAMES[event.source as keyof typeof SOURCE_NAMES]} ↗
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DisconnectButton() {
  return (
    <form action={disconnectSpotify}>
      <button className="text-sm text-neutral-500 underline">Disconnect Spotify</button>
    </form>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900">{text}</p>;
}

function formatWhen(iso: string, timeZone: string | null) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? "America/Los_Angeles",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
