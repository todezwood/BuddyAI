import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getLumaConnection } from "@/lib/luma/store";
import { getMusicTaste, getSpotifyConnection } from "@/lib/music/store";
import { getOwnCard } from "@/lib/profile/store";
import { disconnectLuma } from "../luma/actions";
import { disconnectSpotify } from "../music/actions";
import { AppShell, Loading } from "../_components/app-shell";

export default function ProfilePage() {
  return (
    <AppShell title="Profile">
      <Suspense fallback={<Loading />}>
        <Profile />
      </Suspense>
    </AppShell>
  );
}

async function Profile() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const [own, spotify, taste, luma] = await Promise.all([
    getOwnCard(db, user.id),
    getSpotifyConnection(db, user.id),
    getMusicTaste(db, user.id),
    getLumaConnection(db, user.id),
  ]);

  return (
    <>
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
        <ul className="flex flex-col divide-y divide-neutral-200 rounded-2xl border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          <GoogleCalendarRow user={user} />
          <GmailRow user={user} />
          <AppRow
            name="Spotify"
            detail={
              spotify
                ? `Top and followed artists${taste ? ` · ${taste.artists.length} artists` : ""}`
                : "Find shows by the artists you listen to"
            }
            status={spotify ? "connected" : "off"}
          >
            {spotify ? (
              <div className="flex items-center gap-3 text-sm">
                <Link href="/music" className="underline">
                  View
                </Link>
                <form action={disconnectSpotify}>
                  <button className="text-neutral-500 underline">Disconnect</button>
                </form>
              </div>
            ) : (
              <a href="/api/auth/spotify" className="text-sm underline">
                Connect
              </a>
            )}
          </AppRow>
          <AppRow name="Luma" detail="Discover events near you" status={luma ? "connected" : "off"}>
            {luma ? (
              <div className="flex items-center gap-3 text-sm">
                <Link href="/luma" className="underline">
                  View
                </Link>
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

      <form action="/api/auth/logout" method="post">
        <button className="text-sm text-neutral-500 underline">Sign out</button>
      </form>
    </>
  );
}

function GoogleCalendarRow({ user }: { user: CurrentUser }) {
  return (
    <AppRow
      name="Google Calendar"
      detail="Free/busy for scheduling, and adds plans you agree to"
      status={user.calendarConnected ? "connected" : "off"}
    >
      {user.calendarConnected ? null : (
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

function AppRow({
  name,
  detail,
  status,
  children,
}: {
  name: string;
  detail: string;
  status: "connected" | "off" | "soon";
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <p className="font-medium">{name}</p>
        <p className="text-sm text-neutral-500">{detail}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {status === "connected" ? (
          <span className="text-sm text-green-700 dark:text-green-400">Connected</span>
        ) : status === "soon" ? (
          <span className="text-sm text-neutral-500">Coming soon</span>
        ) : (
          <span className="text-sm text-neutral-500">Not connected</span>
        )}
        {children}
      </div>
    </li>
  );
}
