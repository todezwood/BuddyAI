import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getLumaConnection } from "@/lib/luma/store";
import { AppShell, Loading, primaryButton } from "../_components/app-shell";
import { disconnectLuma } from "./actions";

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const NOTICES: Record<string, string> = {
  connected: "Luma is connected. Ask your Buddy in Chat and it will search Luma for you.",
  denied: "Luma wasn't connected. You can try again any time.",
  invalid_state: "That Luma sign-in expired. Please try again.",
  error: "Something went wrong connecting Luma. Please try again.",
};

export default function LumaPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AppShell title="Luma">
      <p className="-mt-2 text-neutral-600 dark:text-neutral-400">
        Connect Luma so your Buddy can search upcoming public events that fit what you&apos;re into.
      </p>
      <Suspense fallback={<Loading />}>
        <Luma searchParams={searchParams} />
      </Suspense>
    </AppShell>
  );
}

async function Luma({ searchParams }: { searchParams: SearchParams }) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const status = (await searchParams).luma;
  const notice = typeof status === "string" && Object.hasOwn(NOTICES, status) ? NOTICES[status] : undefined;
  const conn = await getLumaConnection(db, user.id);

  if (!conn) {
    return (
      <section className="flex flex-col gap-4">
        {notice && status !== "connected" ? <Notice text={notice} /> : null}
        <a href="/api/auth/luma" className={primaryButton}>
          Connect Luma
        </a>
        <p className="text-sm text-neutral-500">
          Buddy only searches public events. It never creates events, invites anyone or emails on
          your Luma account.
        </p>
      </section>
    );
  }

  return (
    <>
      {notice ? <Notice text={notice} /> : null}
      <section className="flex items-center justify-between gap-4 rounded-2xl border border-neutral-200 p-6 dark:border-neutral-800">
        <p>
          Luma: <span className="text-green-700 dark:text-green-400">connected</span>
        </p>
        <div className="flex items-center gap-3 text-sm">
          <a href="/api/auth/luma" className="underline">
            Reconnect
          </a>
          <form action={disconnectLuma}>
            <button className="text-neutral-500 underline">Disconnect</button>
          </form>
        </div>
      </section>
      <p className="text-sm text-neutral-500">
        Ask your Buddy on the <a href="/chat" className="underline">Chat</a> tab, e.g. &ldquo;anything fun this
        weekend?&rdquo;, and it will search Luma for you.
      </p>
    </>
  );
}

function Notice({ text }: { text: string }) {
  return <p className="rounded-xl bg-neutral-100 p-4 text-sm dark:bg-neutral-900">{text}</p>;
}
