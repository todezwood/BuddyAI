"use client";

import Link from "next/link";

// Shown when a page fails to load (the database is unreachable, a provider errored). The server
// logs carry the details under the same digest.
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="font-display text-2xl">I couldn&apos;t load this page.</h1>
      <p className="text-ink-muted">Something went wrong on my end. Please try again in a moment.</p>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => retry()}
          className="rounded-full bg-accent px-5 py-2.5 font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97]"
        >
          Try again
        </button>
        <Link href="/" className="text-sm text-ink-muted underline underline-offset-2">
          Go home
        </Link>
      </div>
      {digest ? <p className="text-xs text-ink-muted">Error ID: {digest}</p> : null}
    </main>
  );
}
