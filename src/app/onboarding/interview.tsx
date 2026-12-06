"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { ChatLine } from "@/lib/onboarding/interview";
import { finishInterview } from "./actions";

const MIN_ANSWERS = 3;

export function Interview({ initialLines }: { initialLines: ChatLine[] }) {
  const [lines, setLines] = useState(initialLines);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [finishState, finish, finishing] = useActionState(finishInterview, { error: null });
  const started = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

  async function send(text: string | null) {
    setBusy(true);
    setLines((prev) => [
      ...prev,
      ...(text ? [{ role: "user" as const, text }] : []),
      { role: "assistant" as const, text: "" },
    ]);
    try {
      const res = await fetch("/api/onboarding/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok || !res.body) throw new Error(await res.text());
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        setLines((prev) => {
          const last = prev[prev.length - 1];
          return [...prev.slice(0, -1), { ...last, text: last.text + value }];
        });
      }
    } catch {
      setLines((prev) => [
        ...prev.slice(0, -1),
        { role: "assistant", text: "I couldn't reach Buddy. Please try that again." },
      ]);
    } finally {
      setBusy(false);
    }
  }

  // Buddy speaks first on a brand-new interview.
  useEffect(() => {
    if (started.current || initialLines.length > 0) return;
    started.current = true;
    void send(null);
  }, [initialLines.length]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines]);

  const answers = lines.filter((line) => line.role === "user").length;
  const locked = busy || finishing;

  return (
    <section className="flex flex-col gap-4">
      <ol className="flex flex-col gap-3">
        {lines.map((line, i) => (
          <li
            key={i}
            className={
              line.role === "user"
                ? "ml-10 self-end whitespace-pre-wrap rounded-2xl bg-neutral-900 px-4 py-2 text-white dark:bg-white dark:text-neutral-900"
                : "mr-10 self-start whitespace-pre-wrap rounded-2xl bg-neutral-100 px-4 py-2 dark:bg-neutral-800"
            }
          >
            {line.text || <span className="text-neutral-500">Buddy is typing…</span>}
          </li>
        ))}
      </ol>
      <div ref={bottom} />

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const text = draft.trim();
          if (!text || locked) return;
          setDraft("");
          void send(text);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={2000}
          placeholder="Type your answer…"
          aria-label="Your answer"
          disabled={finishing}
          className="flex-1 rounded-full border border-neutral-300 bg-transparent px-4 py-3 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-white"
        />
        <button
          disabled={locked || !draft.trim()}
          className="rounded-full px-5 py-3 bg-accent font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
        >
          Send
        </button>
      </form>

      <form action={finish} className="flex flex-col items-start gap-2">
        <button
          disabled={locked || answers < MIN_ANSWERS}
          className="rounded-full border border-neutral-900 px-5 py-2 text-sm disabled:opacity-40 dark:border-white"
        >
          {finishing ? "Building your profile and Friend Card…" : "Finish"}
        </button>
        {answers < MIN_ANSWERS ? (
          <p className="text-sm text-neutral-500">Answer a few questions to unlock Finish.</p>
        ) : null}
        {finishState.error ? <p className="text-sm text-red-600">{finishState.error}</p> : null}
      </form>
    </section>
  );
}
