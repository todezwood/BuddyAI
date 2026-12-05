import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOnboardingStage } from "@/lib/profile/store";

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
        <Entry />
      </Suspense>
    </main>
  );
}

// Signed-in people go straight into the app (or finish onboarding first).
async function Entry() {
  const user = await getCurrentUser();
  if (user) {
    const stage = await getOnboardingStage(db, user.id);
    redirect(stage === "done" ? "/chat" : stage === "card" ? "/onboarding/card" : "/onboarding");
  }

  return (
    <a
      href="/api/auth/google"
      className="inline-flex w-fit items-center gap-2 rounded-full bg-neutral-900 px-5 py-3 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
    >
      Sign in with Google
    </a>
  );
}
