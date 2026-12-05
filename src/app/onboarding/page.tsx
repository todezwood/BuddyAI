import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { visibleLines } from "@/lib/onboarding/interview";
import { getConversation, getOnboardingStage } from "@/lib/profile/store";
import { Interview } from "./interview";

export default function OnboardingPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Meet your Buddy</h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          A quick chat so your agent knows what you love. Everything you say here stays private to
          your agent. Friends only see a short card you approve at the end.
        </p>
      </header>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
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
