"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { ChatLine } from "@/lib/onboarding/interview";
import { finishInterview } from "./actions";
import { BuddyAvatar } from "@/app/_components/buddy-avatar";

const MIN_ANSWERS = 3;
// The longest answer the server accepts (MAX_ANSWER_CHARS, which lives in server-only code).
const MAX_CHARS = 2000;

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
    // The server refused the answer before replying, so it wasn't stored: take it back out (so it
    // doesn't count toward Finish), put it back in the box ahead of anything typed since, and say why.
    const refused = (message: string) => {
      setLines((prev) => [...prev.slice(0, text ? -2 : -1), { role: "assistant", text: message }]);
      // Capped like the text box, so the restored answer can always be sent again.
      if (text) setDraft((current) => (current.trim() ? `${text} ${current}` : text).slice(0, MAX_CHARS));
    };
    // Once the reply has started, the server may store the answer when it finishes, so the answer
    // stays where it is.
    let replying = false;
    try {
      const res = await fetch("/api/onboarding/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.status === 429) {
        // The usage limit's message is written for the user.
        refused(await res.text());
        return;
      }
      if (!res.ok || !res.body) throw new Error(await res.text());
      replying = true;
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
      if (!replying) {
        refused("I couldn't reach Buddy. Please try that again.");
      } else {
        setLines((prev) => {
          const last = prev[prev.length - 1];
          const note = "I lost the connection there. Reload the page to see where we are.";
          return [...prev.slice(0, -1), { ...last, text: last.text ? `${last.text}\n\n${note}` : note }];
        });
      }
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
          line.role === "user" ? (
            <li
              key={i}
              className="ml-10 self-end whitespace-pre-wrap rounded-bubble rounded-tr-md bg-ink px-4 py-2.5 text-white animate-pop-in"
            >
              {line.text}
            </li>
          ) : (
            <li key={i} className="mr-10 flex items-end gap-2 self-start animate-pop-in">
              <BuddyAvatar
                pose={line.text ? "idle" : "thinking"}
                className={line.text ? "" : "animate-blob-wiggle"}
              />
              <p className="whitespace-pre-wrap rounded-bubble rounded-tl-md bg-sunken px-4 py-2.5">
                {line.text || <span className="text-ink-muted">Buddy is typing…</span>}
              </p>
            </li>
          )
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
          maxLength={MAX_CHARS}
          placeholder="Type your answer…"
          aria-label="Your answer"
          disabled={finishing}
          className="flex-1 rounded-full border border-line-strong bg-surface px-4 py-3 outline-none focus:border-accent-deep"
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
          className="rounded-full border border-ink px-5 py-2 text-sm font-semibold transition hover:bg-sunken disabled:opacity-40"
        >
          {finishing ? "Building your profile and Friend Card…" : "Finish"}
        </button>
        {answers < MIN_ANSWERS ? (
          <p className="text-sm text-ink-muted">Answer a few questions to unlock Finish.</p>
        ) : null}
        {finishState.error ? <p className="text-sm text-danger">{finishState.error}</p> : null}
      </form>
    </section>
  );
}
