import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { DEFAULT_TZ } from "@/lib/calendar/dates";
import { db } from "@/lib/db";
import { getMusicSourceStatus, type SourceStatus } from "@/lib/events/ingest";
import { SOURCE_NAMES } from "@/lib/events/types";
import { getLumaConnection, lumaNeedsReconnect } from "@/lib/luma/store";
import { loadMusicTaste } from "@/lib/music/service";
import type { TasteArtist } from "@/lib/music/taste";
import { getOwnCard } from "@/lib/profile/store";
import { AppShell, Loading } from "../_components/app-shell";
import { AppRow, Notice } from "../_components/ui";
import { disconnectLuma, disconnectSpotify, refreshSpotify } from "./actions";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

// Status the Spotify and Luma OAuth callbacks send back as ?spotify= / ?luma=.
const NOTICES: Record<"spotify" | "luma", Record<string, string>> = {
  spotify: {
    connected: "Spotify is connected. Your Buddy will suggest shows by your artists on your Calendar.",
    denied: "Spotify wasn't connected. You can try again any time.",
    invalid_state: "That Spotify sign-in expired. Please try again.",
    not_allowlisted:
      "Buddy's Spotify app is in development mode, so each Spotify account has to be added to its allowlist first. Ask the Buddy owner to add your Spotify email, then try again.",
    error: "Something went wrong talking to Spotify. Please try again.",
  },
  luma: {
    connected: "Luma is connected. Ask your Buddy in Chat and it will search Luma for you.",
    denied: "Luma wasn't connected. You can try again any time.",
    invalid_state: "That Luma sign-in expired. Please try again.",
    error: "Something went wrong connecting Luma. Please try again.",
  },
};

export default function ProfilePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AppShell title="Profile">
      <Suspense fallback={<Loading />}>
        <Profile searchParams={searchParams} />
      </Suspense>
    </AppShell>
  );
}

async function Profile({ searchParams }: { searchParams: SearchParams }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const params = await searchParams;
  const notices = (["spotify", "luma"] as const)
    .map((key) => {
      const value = params[key];
      return typeof value === "string" && Object.hasOwn(NOTICES[key], value) ? NOTICES[key][value] : null;
    })
    .filter((n): n is string => n !== null);

  const [own, luma] = await Promise.all([getOwnCard(db, user.id), getLumaConnection(db, user.id)]);
  const lumaExpired = luma ? lumaNeedsReconnect(luma) : false;

  return (
    <>
      {notices.map((text) => (
        <Notice key={text} text={text} />
      ))}

      <section className="flex items-center gap-4">
        {user.pictureUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.pictureUrl} alt="" className="h-16 w-16 rounded-full" />
        ) : (
          <span className="h-16 w-16 rounded-full bg-neutral-200 dark:bg-neutral-800" />
        )}
        <div className="min-w-0">
          <p className="text-lg font-medium">{user.name}</p>
          <p className="truncate text-sm text-neutral-500">{user.email}</p>
          <p className="text-sm text-neutral-500">{user.city}</p>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl bg-neutral-100 p-5 dark:bg-neutral-900">
        <p className="text-sm font-medium text-neutral-500">What your friends&apos; agents see</p>
        {own?.approvedAt ? (
          <>
            <p>{own.card.summary}</p>
            <ul className="flex flex-wrap gap-2">
              {own.card.interests.map((interest) => (
                <li
                  key={`${interest.category}-${interest.tag}`}
                  className="rounded-full border border-neutral-300 px-3 py-1 text-sm dark:border-neutral-700"
                >
                  {interest.tag}
                </li>
              ))}
            </ul>
            <Link href="/onboarding/card" className="w-fit text-sm underline">
              Edit my Friend Card
            </Link>
          </>
        ) : (
          <Link href={own ? "/onboarding/card" : "/onboarding"} className="w-fit text-sm underline">
            {own ? "Review my Friend Card" : "Set up my Buddy"}
          </Link>
        )}
      </section>

      <Link
        href="/friends"
        className="flex items-center justify-between rounded-2xl border border-neutral-200 px-5 py-4 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"
      >
        <span className="font-medium">Friends</span>
        <span className="text-neutral-500">›</span>
      </Link>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-medium">Connected apps</h2>
        <ul className={listBox}>
          <GoogleCalendarRow user={user} />
          <GmailRow user={user} />
          <Suspense fallback={<AppRow name="Spotify" detail="Checking…" status="info" />}>
            <SpotifyRow userId={user.id} />
          </Suspense>
          <AppRow
            name="Luma"
            detail="Ask Buddy in Chat and it searches public Luma events for you. Events you register for usually reach your Calendar through Luma&apos;s Google Calendar invite."
            status={lumaExpired ? "reconnect" : luma ? "connected" : "off"}
          >
            {luma ? (
              <div className="flex items-center gap-3 text-sm">
                {lumaExpired && (
                  <a href="/api/auth/luma" className="underline">
                    Reconnect
                  </a>
                )}
                <form action={disconnectLuma}>
                  <button className="text-neutral-500 underline">Disconnect</button>
                </form>
              </div>
            ) : (
              <a href="/api/auth/luma" className="text-sm underline">
                Connect
              </a>
            )}
          </AppRow>
        </ul>
      </section>

      <Suspense fallback={null}>
        <ShowSources city={user.city} />
      </Suspense>

      <form action="/api/auth/logout" method="post">
        <button className="text-sm text-neutral-500 underline">Sign out</button>
      </form>
    </>
  );
}

const listBox =
  "flex flex-col divide-y divide-neutral-200 rounded-2xl border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800";

function GoogleCalendarRow({ user }: { user: CurrentUser }) {
  return (
    <AppRow
      name="Google Calendar"
      detail="Your events appear on your Buddy calendar. Agents only ever see when you're busy, and add plans you agree to."
      status={user.calendarConnected ? "connected" : "off"}
    >
      {user.calendarConnected ? (
        <Link href="/calendar" className="text-sm underline">
          View
        </Link>
      ) : (
        <a href="/api/auth/google" className="text-sm underline">
          Reconnect
        </a>
      )}
    </AppRow>
  );
}

function GmailRow({ user }: { user: CurrentUser }) {
  return (
    <AppRow
      name="Gmail"
      detail="Emails invites to friends who aren't on Buddy yet"
      status={user.gmailSendEnabled ? "connected" : "off"}
    />
  );
}

async function SpotifyRow({ userId }: { userId: string }) {
  let state: Awaited<ReturnType<typeof loadMusicTaste>> | "error";
  try {
    state = await loadMusicTaste(db, userId);
  } catch (error) {
    // Connected, but Spotify failed and there's no earlier snapshot to fall back on.
    console.error("Loading Spotify artists failed", error);
    state = "error";
  }

  if (state === "error") {
    return (
      <AppRow name="Spotify" detail="Couldn't reach Spotify just now." status="connected">
        <div className="flex items-center gap-3 text-sm">
          <form action={refreshSpotify}>
            <button className="underline">Try again</button>
          </form>
          <SpotifyDisconnect />
        </div>
      </AppRow>
    );
  }

  if (state.status === "not_connected" || state.status === "reconnect") {
    return (
      <AppRow
        name="Spotify"
        detail={
          state.status === "reconnect"
            ? "Spotify access expired or was revoked. Connect again to keep finding shows."
            : "Find shows by the artists you listen to. Buddy reads your top and followed artists only."
        }
        status={state.status === "reconnect" ? "reconnect" : "off"}
      >
        <a href="/api/auth/spotify" className="text-sm underline">
          Connect
        </a>
      </AppRow>
    );
  }

  if (state.status === "not_allowlisted") {
    return (
      <AppRow name="Spotify" detail={NOTICES.spotify.not_allowlisted} status="reconnect">
        <SpotifyDisconnect />
      </AppRow>
    );
  }

  const { artists } = state.taste;
  return (
    <AppRow
      name="Spotify"
      detail={`Top and followed artists · ${artists.length} artists. Shows by them appear on your Calendar as suggestions.`}
      status="connected"
      extra={<TopArtists artists={artists} />}
    >
      <div className="flex items-center gap-3 text-sm">
        <form action={refreshSpotify}>
          <button className="underline">Refresh</button>
        </form>
        <SpotifyDisconnect />
      </div>
    </AppRow>
  );
}

function SpotifyDisconnect() {
  return (
    <form action={disconnectSpotify}>
      <button className="text-sm text-neutral-500 underline">Disconnect</button>
    </form>
  );
}

function TopArtists({ artists }: { artists: TasteArtist[] }) {
  if (!artists.length) {
    return (
      <p className="text-sm text-neutral-500">
        Spotify didn&apos;t return any top or followed artists yet. Listen a bit more, then hit Refresh.
      </p>
    );
  }
  return (
    <details className="group">
      <summary className="cursor-pointer text-sm text-neutral-500 select-none">
        Your artists <span className="group-open:hidden">(show)</span>
      </summary>
      <ul className="mt-3 flex flex-wrap gap-2">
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
    </details>
  );
}

function sourceDetail(s: SourceStatus, city: string): string {
  switch (s.state) {
    case "ok":
      return `${s.eventCount ?? 0} shows in ${city} as of ${s.fetchedAt?.toLocaleDateString("en-US", { timeZone: DEFAULT_TZ, month: "short", day: "numeric" })}`;
    case "never":
      return "Checked the first time you open your Calendar with Spotify connected";
    case "blocked":
      return "Not answering Buddy right now, so its shows may be out of date";
    case "error":
      return "Couldn't be reached last time; Buddy retries within the hour";
    case "not_configured":
      return "Waiting on an API key";
    case "unsupported_city":
      return `Doesn't cover ${city} yet`;
  }
}

async function ShowSources({ city }: { city: string }) {
  const sources = await getMusicSourceStatus(db, city);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-medium">Show sources</h2>
        <p className="text-sm text-neutral-500">
          Where Buddy looks for shows by your Spotify artists. Nothing to connect.
        </p>
      </div>
      <ul className={listBox}>
        {sources.map((s) => (
          <AppRow key={s.source} name={SOURCE_NAMES[s.source]} detail={sourceDetail(s, city)} status="info" />
        ))}
      </ul>
    </section>
  );
}
