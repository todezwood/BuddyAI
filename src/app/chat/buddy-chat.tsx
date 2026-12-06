"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { MAX_MESSAGE_CHARS, type ChatFrame, type ChatItem, type EventCard } from "@/lib/chat/types";
import { formatPrice, formatWhen, SOURCE_NAMES } from "../_components/format";
import { startOver } from "./actions";
import { PlanNotice } from "./plan-notice";
import { streamChat } from "./stream";
import { usePlanNotices, type PlacedNotice } from "./use-plan-notices";
import { MicButton } from "./voice/mic-button";
import { useVoice } from "./voice/use-voice";

const SUGGESTIONS = ["What's fun this weekend?", "Any shows I'd like coming up?", "Find me a good food event"];

export function BuddyChat({
  initialItems,
  initialNotices = [],
  voiceEnabled = false,
}: {
  initialItems: ChatItem[];
  initialNotices?: PlacedNotice[];
  voiceEnabled?: boolean;
}) {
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

  // Typed and spoken messages both go through here; a spoken one also hands each frame to the
  // voice player (onFrame), which reads the reply aloud.
  const send = useCallback(async (text: string, voice?: { onFrame: (frame: ChatFrame) => void }) => {
    const handle = (frame: ChatFrame) => {
      apply(frame);
      voice?.onFrame(frame);
    };
    setBusy(true);
    setStatus("Thinking…");
    setItems((prev) => [...prev, { kind: "user", text }]);
    try {
      await streamChat({ text, voice: Boolean(voice) }, handle);
    } catch {
      handle({ type: "error", text: "I couldn't reach Buddy. Please try that again." });
    } finally {
      setStatus(null);
      setBusy(false);
    }
  }, []);

  const voice = useVoice({ sendTurn: useCallback((text, onFrame) => send(text, { onFrame }), [send]) });
  const voiceIdle = voice.state === "idle";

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
    if (!clean || busy || !voiceIdle) return;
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
      {status ? <p className="text-sm text-neutral-500">{status}</p> : null}

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] mt-auto flex flex-col gap-2 bg-background pb-4 pt-4">
        {items.length === 0 && !busy ? (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                onClick={() => submit(s)}
                className="rounded-full border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-900"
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
            className="min-w-0 flex-1 rounded-full border border-neutral-300 bg-transparent px-5 py-3 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-white"
          />
          {voiceEnabled && voice.ready && voice.supported ? (
            <MicButton
              state={voice.state}
              seconds={voice.seconds}
              // A typed message's reply is on its way; a spoken one can still be interrupted.
              disabled={busy && !voice.roundActive && voiceIdle}
              onTap={voice.tap}
            />
          ) : null}
          <button
            disabled={busy || !voiceIdle || !draft.trim()}
            className="rounded-full bg-neutral-900 px-5 py-3 text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            Send
          </button>
        </form>
        {voiceEnabled && voice.ready && !voice.supported && voice.inAppBrowser ? (
          <p className="text-center text-xs text-neutral-500">Open Buddy in Safari or Chrome to talk to it.</p>
        ) : voice.hint ? (
          <p className="text-center text-xs text-neutral-500" role="status">
            {voice.hint}
          </p>
        ) : null}
        {items.length > 0 && !busy && voiceIdle ? (
          <div className="flex justify-center gap-3 text-xs text-neutral-500">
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
          <li key={card.id} className="flex gap-4 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
            {card.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.coverUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
            ) : null}
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">{card.title}</p>
              <p className="text-sm text-neutral-500">
                {[formatWhen(card.startAt, card.timezone), place, price].filter(Boolean).join(" · ")}
              </p>
              <a href={card.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline">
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
  return (
    <p
      className={
        item.kind === "user"
          ? "ml-10 w-fit max-w-[85%] self-end whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-neutral-900 px-4 py-3 text-white dark:bg-white dark:text-neutral-900"
          : "w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-neutral-100 px-4 py-3 dark:bg-neutral-900"
      }
    >
      {item.text}
    </p>
  );
}
