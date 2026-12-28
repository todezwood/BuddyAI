"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { MAX_MESSAGE_CHARS, type ChatFrame, type ChatItem, type EventCard, type PickerView } from "@/lib/chat/types";
import { directionsUrl, type PlaceSource } from "@/lib/places/sources";
import { BuddyAvatar } from "../_components/buddy-avatar";
import { EventImage } from "../_components/event-image";
import { formatPrice, formatWhen } from "../_components/format";
import { JamBaseCredit } from "../_components/jambase-credit";
import { startOver } from "./actions";
import { FriendPicker } from "./friend-picker";
import { PlanNotice } from "./plan-notice";
import { ChatLimitReached, streamChat } from "./stream";
import { usePlanNotices, type PlacedNotice } from "./use-plan-notices";
import { MicButton } from "./voice/mic-button";
import { useVoice } from "./voice/use-voice";

// A plan card arrived or changed. The same card is updated in place (Buddy sent it, or it was
// tapped); a new card replaces any older one still waiting, as on the server.
function withPicker(items: ChatItem[], picker: PickerView): ChatItem[] {
  if (items.some((i) => i.kind === "picker" && i.picker.id === picker.id)) {
    return items.map((i) => (i.kind === "picker" && i.picker.id === picker.id ? { kind: "picker", picker } : i));
  }
  const older = items.map((i): ChatItem =>
    i.kind === "picker" && i.picker.state === "pending" && picker.state === "pending" ? { kind: "picker", picker: { ...i.picker, state: "replaced" } } : i,
  );
  return [...older, { kind: "picker", picker }];
}

const SUGGESTIONS = ["What's fun this weekend?", "Any live music I'd like coming up?", "Find me a good food event"];

export function BuddyChat({
  initialItems,
  initialNotices = [],
  voiceEnabled = false,
  jambaseEnabled = false,
}: {
  initialItems: ChatItem[];
  initialNotices?: PlacedNotice[];
  voiceEnabled?: boolean;
  jambaseEnabled?: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  // Plans with friends that Buddy surfaced, placed between chat items (src/lib/agents).
  const { notices, updatePlan, clearNotices } = usePlanNotices(initialNotices, items.length);
  // Its data can be in replies, cards or plan notices, so one credit covers the page.
  const showJamBase =
    jambaseEnabled ||
    items.some((i) => i.kind === "cards" && i.cards.some((c) => c.source === "jambase")) ||
    notices.some((n) => n.plan?.event?.source === "jambase");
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
      if (frame.type === "places") return [...prev, { kind: "places", places: frame.places }];
      if (frame.type === "picker") return withPicker(prev, frame.picker);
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
    } catch (error) {
      handle({
        type: "error",
        text: error instanceof ChatLimitReached ? error.message : "I couldn't reach Buddy. Please try that again.",
      });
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
          {i < items.length ? <Item item={items[i]} onPicker={(picker) => setItems((prev) => withPicker(prev, picker))} /> : null}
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
            className="rounded-full bg-accent px-5 py-3 font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
          >
            Send
          </button>
        </form>
        {voiceEnabled && voice.ready && !voice.supported && voice.inAppBrowser ? (
          <p className="text-center text-xs text-ink-muted">Open Buddy in Safari or Chrome to talk to it.</p>
        ) : voice.hint ? (
          <p className="text-center text-xs text-ink-muted" role="status">
            {voice.hint}
          </p>
        ) : null}
        {items.length > 0 && !busy && voiceIdle ? (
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
        {showJamBase ? <JamBaseCredit /> : null}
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
            {card.coverUrl ? <EventImage src={card.coverUrl} source={card.source} /> : null}
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-medium">
                <a href={card.url} target="_blank" rel="nofollow noreferrer" className="hover:underline">
                  {card.title}
                </a>
              </p>
              <p className="text-sm text-ink-muted">
                {[formatWhen(card.startAt, card.timezone), place, price].filter(Boolean).join(" · ")}
              </p>
              <a href={card.url} target="_blank" rel="nofollow noreferrer" className="w-fit text-sm text-accent-deep underline underline-offset-2">
                {card.unavailable ? "No longer listed · " : card.soldOut ? "Sold out · " : null}View event ↗
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// The Google Maps sources for the reply just above, as Google's terms ask: right after the
// reply, each source's title exactly as Google gave it, linked to its page, and "Google Maps"
// never translated, in Roboto (or the closest system font), regular weight, gray.
function PlaceSources({ places }: { places: PlaceSource[] }) {
  return (
    <div className="ml-9 flex max-w-[85%] animate-pop-in flex-col gap-1.5 rounded-card border border-line bg-surface px-4 py-3">
      <p translate="no" className="text-xs text-[#5E5E5E]" style={{ fontFamily: "Roboto, Arial, sans-serif", fontWeight: 400 }}>
        Sources · Google Maps
      </p>
      <ul className="flex flex-col gap-1">
        {places.map((place) => (
          <li key={place.id} className="flex flex-wrap items-baseline gap-x-3 text-sm">
            <a
              href={place.url}
              target="_blank"
              rel="noreferrer"
              translate="no"
              className="text-[#1F1F1F] underline underline-offset-2"
              style={{ fontFamily: "Roboto, Arial, sans-serif", fontWeight: 400 }}
            >
              {place.title} ↗
            </a>
            <a href={directionsUrl(place)} target="_blank" rel="noreferrer" className="text-xs text-accent-deep underline underline-offset-2">
              Directions
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

// One chat item: something the user said, Buddy's words, the events Buddy showed, a plan card, or
// the Google Maps sources under a reply.
function Item({ item, onPicker }: { item: ChatItem; onPicker: (picker: PickerView) => void }) {
  if (item.kind === "cards") return <Cards cards={item.cards} />;
  if (item.kind === "places") return <PlaceSources places={item.places} />;
  if (item.kind === "picker") return <FriendPicker key={`${item.picker.id}:${item.picker.state}`} picker={item.picker} onChange={onPicker} />;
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
