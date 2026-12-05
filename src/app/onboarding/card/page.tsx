import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOwnCard } from "@/lib/profile/store";
import { CardEditor } from "./card-editor";

export default function FriendCardPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Your Friend Card</h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          This is the only thing your friends&apos; agents can see about you. It helps them suggest
          plans you&apos;d actually like. Edit anything, then approve it.
        </p>
      </header>
      <Suspense fallback={<p className="text-neutral-500">Loading…</p>}>
        <CardLoader />
      </Suspense>
    </main>
  );
}

async function CardLoader() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const own = await getOwnCard(db, user.id);
  if (!own) redirect("/onboarding");
  return <CardEditor initial={own.card} approved={Boolean(own.approvedAt)} />;
}
