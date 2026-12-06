import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { visibleLines } from "@/lib/onboarding/interview";
import { getConversation, getOnboardingStage } from "@/lib/profile/store";
import { Interview } from "./interview";
import { BuddyAvatar } from "@/app/_components/buddy-avatar";

export default function OnboardingPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-3">
        <BuddyAvatar size={56} pose="happy" label="Buddy" />
        <h1 className="font-display-soft text-3xl font-semibold text-balance">Meet your Buddy</h1>
        <p className="text-ink-muted">
          A quick chat so I know what you love. Everything you tell me stays with your Buddy.
          Friends only see a short card, and you approve it first.
        </p>
      </header>
      <Suspense fallback={<p className="text-ink-muted">Loading…</p>}>
        <InterviewLoader />
      </Suspense>
    </main>
  );
}

async function InterviewLoader() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const stage = await getOnboardingStage(db, user.id);
  if (stage === "card") redirect("/onboarding/card");
  if (stage === "done") redirect("/");

  const lines = visibleLines(await getConversation(db, user.id));
  return <Interview initialLines={lines} />;
}
