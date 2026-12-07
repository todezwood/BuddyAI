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
import { SourceRow, Notice } from "../_components/ui";
import { disconnectLuma, disconnectSpotify, refreshSpotify } from "./actions";
import { BuddyAvatar } from "../_components/buddy-avatar";
import { logError } from "@/lib/log";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

// Status the OAuth callbacks send back as ?spotify= / ?luma= / ?google=. Google only comes back
// here when a signed-in person reconnected Calendar and it didn't work.
const NOTICES: Record<"spotify" | "luma" | "google", Record<string, string>> = {
  spotify: {
    connected: "Spotify is connected. Your Buddy will suggest events by your artists on your Calendar.",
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
  google: {
    email_unverified:
      "Google wasn't reconnected because your Google account's email address isn't verified. Verify it with Google, then reconnect. Nothing changed on Buddy's side, so Calendar keeps working as it did.",
    access_denied: "Google wasn't reconnected. Buddy needs your OK in Google to read your calendar.",
    invalid_state: "That Google sign-in expired. Please try again.",
    google_failed: "Something went wrong talking to Google. Please try again in a minute.",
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
  const notices = (["spotify", "luma", "google"] as const)
    .map((key) => {
      const value = params[key];
      if (typeof value !== "string") return null;
      if (Object.hasOwn(NOTICES[key], value)) return NOTICES[key][value];
      // Google can send other error codes; they all mean the reconnect didn't work.
      return key === "google" ? NOTICES.google.google_failed : null;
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
          <img src={user.pictureUrl} alt="" className="h-16 w-16 rounded-full ring-2 ring-accent ring-offset-2 ring-offset-canvas" />
        ) : (
          <span className="h-16 w-16 rounded-full bg-accent" />
        )}
        <div className="min-w-0">
          <p className="text-lg font-semibold">{user.name}</p>
          <p className="truncate text-sm text-ink-muted">{user.email}</p>
          <p className="text-sm text-ink-muted">{user.city}</p>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-card bg-surface p-5 shadow-card">
        <div className="flex items-center gap-2">
          <BuddyAvatar size={24} />
          <p className="text-sm font-medium text-ink-muted">What your friends&apos; Buddies see</p>
        </div>
        {own?.approvedAt ? (
          <>
            <p>{own.card.summary}</p>
            <ul className="flex flex-wrap gap-2">
              {own.card.interests.map((interest) => (
                <li
                  key={`${interest.category}-${interest.tag}`}
                  className="rounded-full bg-accent-tint px-3 py-1 text-sm"
                >
                  {interest.tag}
                </li>
              ))}
            </ul>
            <Link href="/onboarding/card" className="w-fit text-sm text-accent-deep underline underline-offset-2">
              Edit my Friend Card
            </Link>
          </>
        ) : (
          <Link href={own ? "/onboarding/card" : "/onboarding"} className="w-fit text-sm text-accent-deep underline underline-offset-2">
            {own ? "Review my Friend Card" : "Set up my Buddy"}
          </Link>
        )}
      </section>

      <Link
        href="/friends"
        className="flex items-center justify-between rounded-card border border-line bg-surface px-5 py-4 hover:bg-sunken"
      >
        <span className="font-medium">Friends</span>
        <span className="text-ink-muted">›</span>
      </Link>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold">Sources</h2>
          <p className="text-sm text-ink-muted">Where Buddy looks for things to do, and what it learns from.</p>
        </div>
        <ul className={listBox}>
          <GoogleCalendarRow user={user} />
          <Suspense fallback={<SourceRow name="Spotify" detail="Checking…" status="info" />}>
            <SpotifyRow userId={user.id} />
          </Suspense>
          <SourceRow
            name="Luma"
            detail="Ask Buddy in Chat and it searches public Luma events for you. Events you register for usually reach your Calendar through Luma&apos;s Google Calendar invite."
            status={lumaExpired ? "reconnect" : luma ? "connected" : "off"}
          >
            {luma ? (
              <div className="flex items-center gap-3 text-sm">
                {lumaExpired && (
                  <a href="/api/auth/luma" className="text-accent-deep underline underline-offset-2">
                    Reconnect
                  </a>
                )}
                <form action={disconnectLuma}>
                  <button className="text-ink-muted underline underline-offset-2">Disconnect</button>
                </form>
              </div>
            ) : (
              <a href="/api/auth/luma" className="text-sm text-accent-deep underline underline-offset-2">
                Connect
              </a>
            )}
          </SourceRow>
        </ul>
      </section>

      <Suspense fallback={null}>
        <ArtistEventSources city={user.city} />
      </Suspense>

      {/* Gmail isn't a Source: it sends invites and finds nothing. */}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Account</h2>
        <ul className={listBox}>
          <GmailRow user={user} />
        </ul>
      </section>

      <form action="/api/auth/logout" method="post">
        <button className="text-sm text-ink-muted underline underline-offset-2">Sign out</button>
      </form>
    </>
  );
}

const listBox =
  "flex flex-col divide-y divide-line rounded-card border border-line bg-surface";

function GoogleCalendarRow({ user }: { user: CurrentUser }) {
  return (
    <SourceRow
      name="Google Calendar"
      detail="Your events appear on your Buddy calendar. Agents only ever see when you're busy, and add plans you agree to."
      status={user.calendarConnected ? "connected" : "off"}
    >
      {user.calendarConnected ? (
        <Link href="/calendar" className="text-sm text-accent-deep underline underline-offset-2">
          View
        </Link>
      ) : (
        <a href="/api/auth/google" className="text-sm text-accent-deep underline underline-offset-2">
          Reconnect
        </a>
      )}
    </SourceRow>
  );
}

function GmailRow({ user }: { user: CurrentUser }) {
  return (
    <SourceRow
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
    logError("music", "loading Spotify artists failed", error, { user: userId });
    state = "error";
  }

  if (state === "error") {
    return (
      <SourceRow name="Spotify" detail="Couldn't reach Spotify just now." status="connected">
        <div className="flex items-center gap-3 text-sm">
          <form action={refreshSpotify}>
            <button className="text-accent-deep underline underline-offset-2">Try again</button>
          </form>
          <SpotifyDisconnect />
        </div>
      </SourceRow>
    );
  }

  if (state.status === "not_connected" || state.status === "reconnect") {
    return (
      <SourceRow
        name="Spotify"
        detail={
          state.status === "reconnect"
            ? "Spotify access expired or was revoked. Connect again to keep finding events by your artists."
            : "Find events by the artists you listen to. Buddy reads your top and followed artists only."
        }
        status={state.status === "reconnect" ? "reconnect" : "off"}
      >
        <a href="/api/auth/spotify" className="text-sm text-accent-deep underline underline-offset-2">
          Connect
        </a>
      </SourceRow>
    );
  }

  if (state.status === "not_allowlisted") {
    return (
      <SourceRow name="Spotify" detail={NOTICES.spotify.not_allowlisted} status="reconnect">
        <SpotifyDisconnect />
      </SourceRow>
    );
  }

  const { artists } = state.taste;
  return (
    <SourceRow
      name="Spotify"
      detail={`Top and followed artists · ${artists.length} artists. Their events appear on your Calendar as suggestions.`}
      status="connected"
      extra={<TopArtists artists={artists} />}
    >
      <div className="flex items-center gap-3 text-sm">
        <form action={refreshSpotify}>
          <button className="text-accent-deep underline underline-offset-2">Refresh</button>
        </form>
        <SpotifyDisconnect />
      </div>
    </SourceRow>
  );
}

function SpotifyDisconnect() {
  return (
    <form action={disconnectSpotify}>
      <button className="text-sm text-ink-muted underline underline-offset-2">Disconnect</button>
    </form>
  );
}

function TopArtists({ artists }: { artists: TasteArtist[] }) {
  if (!artists.length) {
    return (
      <p className="text-sm text-ink-muted">
        Spotify didn&apos;t return any top or followed artists yet. Listen a bit more, then hit Refresh.
      </p>
    );
  }
  return (
    <details className="group">
      <summary className="cursor-pointer text-sm text-ink-muted select-none">
        Your artists <span className="group-open:hidden">(show)</span>
      </summary>
      <ul className="mt-3 flex flex-wrap gap-2">
        {artists.slice(0, 30).map((a) => (
          <li
            key={a.spotifyId}
            className="flex items-center gap-2 rounded-full border border-line-strong py-1 pl-1 pr-3 text-sm"
          >
            {a.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={a.imageUrl} alt="" className="h-6 w-6 rounded-full object-cover" />
            ) : (
              <span className="h-6 w-6 rounded-full bg-line" />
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
      return `${s.eventCount ?? 0} events in ${city} as of ${s.fetchedAt?.toLocaleDateString("en-US", { timeZone: DEFAULT_TZ, month: "short", day: "numeric" })}`;
    case "never":
      return "Checked the first time you open your Calendar with Spotify connected";
    case "blocked":
      return "Not answering Buddy right now, so its events may be out of date";
    case "error":
      return "Couldn't be reached last time; Buddy retries within the hour";
    case "not_configured":
      return "Waiting on an API key";
    case "unsupported_city":
      return `Doesn't cover ${city} yet`;
  }
}

async function ArtistEventSources({ city }: { city: string }) {
  const sources = await getMusicSourceStatus(db, city);
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold">Where Buddy looks for music</h2>
        <p className="text-sm text-ink-muted">
          Buddy checks these for events by your Spotify artists. Nothing to connect.
        </p>
      </div>
      <ul className={listBox}>
        {sources.map((s) => (
          <SourceRow key={s.source} name={SOURCE_NAMES[s.source] ?? s.source} detail={sourceDetail(s, city)} status="info" />
        ))}
      </ul>
    </section>
  );
}
