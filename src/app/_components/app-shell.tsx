import { BottomNav } from "./bottom-nav";

// Signed-in screens: page content plus the Chat / Calendar / Profile tab bar.
export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 pb-28 pt-8">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        {children}
      </main>
      <BottomNav />
    </>
  );
}

export const primaryButton =
  "w-fit rounded-full bg-neutral-900 px-5 py-2 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200";

export function Loading({ text = "Loading…" }: { text?: string }) {
  return <p className="text-neutral-500">{text}</p>;
}
