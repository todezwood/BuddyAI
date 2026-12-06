"use client";

import { Fragment, useEffect, useState } from "react";
import { MAX_MESSAGE_CHARS, type ChatFrame, type ChatItem, type EventCard } from "@/lib/chat/types";
import { BuddyAvatar } from "../_components/buddy-avatar";
import { formatPrice, formatWhen, SOURCE_NAMES } from "../_components/format";
import { startOver } from "./actions";
import { PlanNotice } from "./plan-notice";
import { usePlanNotices, type PlacedNotice } from "./use-plan-notices";

const SUGGESTIONS = ["What's fun this weekend?", "Any shows I'd like coming up?", "Find me a good food event"];

export function BuddyChat({ initialItems, initialNotices = [] }: { initialItems: ChatItem[]; initialNotices?: PlacedNotice[] }) {
  const [items, setItems] = useState(initialItems);
  // Plans with friends that Buddy surfaced, placed between chat items (src/lib/agents).
  const { notices, updatePlan, clearNotices } = usePlanNotices(initialNotices, items.length);
  const latestForPlan = new Map(notices.map((n) => [n.plan?.id ?? n.id, n.id]));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Follow the conversation to the very bottom of the page: scrolling to the last message alone
  // leaves it hidden behind the sticky message box and the tab bar.
  useEffect(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
  }, [items, status, notices.length]);

  function apply(frame: ChatFrame) {
    if (frame.type === "status") return setStatus(frame.text);
    if (frame.type === "done") return;
    setStatus(null);
    setItems((prev) => {
      const last = prev.at(-1);
      if (frame.type === "cards") return [...prev, { kind: "cards", cards: frame.cards }];
      if (last?.kind === "buddy" && frame.type === "text") {
        return [...prev.slice(0, -1), { kind: "buddy", text: last.text + frame.text }];
      }
      return [...prev, { kind: "buddy", text: frame.text }];
    });
  }

  async function send(text: string) {
    setBusy(true);
    setStatus("Thinking…");
    setItems((prev) => [...prev, { kind: "user", text }]);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok || !res.body) throw new Error(await res.text());
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) if (line.trim()) apply(JSON.parse(line) as ChatFrame);
      }
    } catch {
      apply({ type: "error", text: "I couldn't reach Buddy. Please try that again." });
    } finally {
      setStatus(null);
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    try {
      await startOver();
      setItems([]);
      // Plans still waiting on an answer come back at the top on the next poll.
      clearNotices();
    } catch {
      apply({ type: "error", text: "I couldn't start over just now. Please try again." });
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  function submit(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setDraft("");
    void send(clean);
  }

  return (
    <>
      {Array.from({ length: items.length + 1 }, (_, i) => (
        <Fragment key={i}>
          {notices
            .filter((n) => Math.min(n.at, items.length) === i)
            .map((n) => (
              <PlanNotice key={n.id} notice={n} withCard={latestForPlan.get(n.plan?.id ?? n.id) === n.id} onPlan={updatePlan} />
            ))}
          {i < items.length ? <Item item={items[i]} /> : null}
        </Fragment>
      ))}
      {status ? (
        <p className="flex items-center gap-2 text-sm text-ink-soft" aria-live="polite">
          <BuddyAvatar pose="thinking" size={28} className="animate-blob-wiggle" />
          {status}
        </p>
      ) : null}

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] mt-auto flex flex-col gap-2 bg-canvas pb-4 pt-4">
        {items.length === 0 && !busy ? (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => submit(s)}
                className="rounded-full border border-line-strong bg-surface px-3 py-1.5 text-sm transition hover:bg-accent-tint active:scale-[0.97]"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit(draft);
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_MESSAGE_CHARS}
            placeholder="Ask Buddy anything…"
            aria-label="Message Buddy"
            className="min-w-0 flex-1 rounded-full border border-line-strong bg-surface px-5 py-3 outline-none placeholder:text-ink-soft focus:border-accent-deep"
          />
          <button
            disabled={busy || !draft.trim()}
            className="rounded-full bg-accent px-5 py-3 font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
          >
            Send
          </button>
        </form>
        {items.length > 0 && !busy ? (
          <div className="flex justify-center gap-3 text-xs text-ink-muted">
            {confirming ? (
              <>
                <span>Erase this conversation?</span>
                <button onClick={() => void clear()} className="underline">
                  Erase
                </button>
                <button onClick={() => setConfirming(false)} className="underline">
                  Keep it
                </button>
              </>
            ) : (
              <button onClick={() => setConfirming(true)} className="underline">
                Start over
              </button>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

function Cards({ cards }: { cards: EventCard[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {cards.map((card) => {
        const place = card.venue ?? card.neighborhood;
        const price = formatPrice(card.priceCents);
        return (
          <li key={card.id} className="flex animate-pop-in gap-4 rounded-card border border-line bg-surface p-4">
            {card.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.coverUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
            ) : null}
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">{card.title}</p>
              <p className="text-sm text-ink-muted">
                {[formatWhen(card.startAt, card.timezone), place, price].filter(Boolean).join(" · ")}
              </p>
              <a href={card.url} target="_blank" rel="noreferrer" className="w-fit text-sm text-accent-deep underline underline-offset-2">
                {card.soldOut ? "Sold out" : `View on ${SOURCE_NAMES[card.source] ?? card.source}`} ↗
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// One chat item: something the user said, Buddy's words, or the events Buddy showed.
function Item({ item }: { item: ChatItem }) {
  if (item.kind === "cards") return <Cards cards={item.cards} />;
  if (item.kind === "user") {
    return (
      <p className="ml-10 w-fit max-w-[85%] animate-pop-in self-end whitespace-pre-wrap rounded-bubble rounded-tr-md bg-ink px-4 py-3 text-white">
        {item.text}
      </p>
    );
  }
  return (
    <div className="flex max-w-[85%] items-start gap-2">
      <BuddyAvatar size={28} className="mt-1" />
      <p className="w-fit animate-pop-in whitespace-pre-wrap rounded-bubble rounded-tl-md bg-sunken px-4 py-3">{item.text}</p>
    </div>
  );
}
