import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOwnCard } from "@/lib/profile/store";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-16">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">Buddy</h1>
        <p className="text-lg text-neutral-600 dark:text-neutral-400">
          Your social agent finds things you&apos;ll love, checks with your friends&apos; agents,
          finds a time that works, and gets it on the calendar.
        </p>
      </header>

      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <Account />
      </Suspense>
    </main>
  );
}

async function Account() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <a
        href="/api/auth/google"
        className="inline-flex w-fit items-center gap-2 rounded-full bg-neutral-900 px-5 py-3 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
      >
        Sign in with Google
      </a>
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
      <div className="flex items-center gap-3">
        {user.pictureUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.pictureUrl} alt="" className="h-10 w-10 rounded-full" />
        ) : null}
        <div>
          <p className="font-medium">{user.name}</p>
          <p className="text-sm text-neutral-500">{user.email}</p>
        </div>
      </div>
      <OnboardingStatus userId={user.id} />
      <p className="text-sm">
        Google Calendar:{" "}
        {user.calendarConnected ? (
          <span className="text-green-700 dark:text-green-400">connected</span>
        ) : (
          <a href="/api/auth/google" className="underline">
            reconnect
          </a>
        )}
      </p>
      <p className="text-sm">
        Music:{" "}
        <a href="/music" className="underline">
          shows by your Spotify artists
        </a>
      </p>
      <form action="/api/auth/logout" method="post">
        <button className="text-sm text-neutral-500 underline">Sign out</button>
      </form>
    </section>
  );
}

async function OnboardingStatus({ userId }: { userId: string }) {
  const own = await getOwnCard(db, userId);

  if (!own?.approvedAt) {
    return (
      <div className="flex flex-col gap-3 rounded-xl bg-neutral-100 p-4 dark:bg-neutral-900">
        <p>
          {own
            ? "Your Friend Card is ready for review."
            : "Tell your Buddy what you're into so it can start finding things for you."}
        </p>
        <a
          href={own ? "/onboarding/card" : "/onboarding"}
          className="w-fit rounded-full bg-neutral-900 px-5 py-2 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
        >
          {own ? "Review my Friend Card" : "Set up my Buddy"}
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-neutral-100 p-4 dark:bg-neutral-900">
      <p className="text-sm font-medium text-neutral-500">What your friends&apos; agents see</p>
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
      <div className="flex gap-4 text-sm">
        <a href="/onboarding/card" className="underline">
          Edit my Friend Card
        </a>
        <a href="/friends" className="underline">
          Friends
        </a>
      </div>
    </div>
  );
}
