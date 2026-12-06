import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOnboardingStage } from "@/lib/profile/store";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-16">
      <header className="flex flex-col gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG, nothing to optimize */}
        <img src="/buddy-mark.svg" alt="Buddy" width={64} height={64} className="animate-blob-breathe" />
        <h1 className="font-display-soft text-4xl leading-[1.05] font-semibold text-balance sm:text-5xl">
          Plans with friends, minus the group chat.
        </h1>
        <p className="text-lg text-ink-muted">
          Your Buddy finds things you&apos;ll love, checks with your friends&apos; Buddies, and
          finds a time that works. You just say yes.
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
      className="inline-flex w-fit items-center gap-2 rounded-full px-6 py-3 bg-accent font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97]"
    >
      Continue with Google
    </a>
  );
}
