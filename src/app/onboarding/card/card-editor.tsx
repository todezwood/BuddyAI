"use client";

import { useActionState, useState } from "react";
import { CATEGORIES, FRIEND_CARD_LIMITS, type FriendCard } from "@/lib/profile/schemas";
import { approveFriendCard } from "../actions";

const LEVELS = ["high", "medium", "low"] as const;
const field =
  "rounded-xl border border-line-strong bg-surface px-3 py-2 outline-none focus:border-accent-deep";

export function CardEditor({ initial, approved }: { initial: FriendCard; approved: boolean }) {
  const [card, setCard] = useState(initial);
  const [notInto, setNotInto] = useState(initial.notInto.join(", "));
  const [state, approve, approving] = useActionState(approveFriendCard, { error: null });

  const toSubmit: FriendCard = {
    ...card,
    interests: card.interests.filter((interest) => interest.tag.trim()),
    notInto: notInto
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  };

  function updateInterest(index: number, patch: Partial<FriendCard["interests"][number]>) {
    setCard((prev) => ({
      ...prev,
      interests: prev.interests.map((interest, i) => (i === index ? { ...interest, ...patch } : interest)),
    }));
  }

  return (
    <form action={approve} className="flex flex-col gap-6">
      <input type="hidden" name="card" value={JSON.stringify(toSubmit)} />

      <label className="flex flex-col gap-2">
        <span className="font-medium">Summary</span>
        <textarea
          value={card.summary}
          onChange={(e) => setCard({ ...card, summary: e.target.value })}
          rows={2}
          maxLength={FRIEND_CARD_LIMITS.summary}
          className={field}
        />
      </label>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 font-medium">Interests</legend>
        {card.interests.map((interest, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input
              value={interest.tag}
              onChange={(e) => updateInterest(i, { tag: e.target.value })}
              aria-label="Interest"
              maxLength={FRIEND_CARD_LIMITS.tag}
              className={`${field} min-w-0 flex-1`}
            />
            <select
              value={interest.category}
              onChange={(e) => updateInterest(i, { category: e.target.value as FriendCard["interests"][number]["category"] })}
              aria-label="Category"
              className={field}
            >
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select
              value={interest.level}
              onChange={(e) => updateInterest(i, { level: e.target.value as (typeof LEVELS)[number] })}
              aria-label="How much"
              className={field}
            >
              {LEVELS.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setCard({ ...card, interests: card.interests.filter((_, j) => j !== i) })}
              className="px-2 text-sm text-ink-muted underline underline-offset-2"
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setCard({ ...card, interests: [...card.interests, { category: "other", tag: "", level: "medium" }] })
          }
          className="w-fit text-sm text-accent-deep underline underline-offset-2"
        >
          Add an interest
        </button>
      </fieldset>

      <label className="flex flex-col gap-2">
        <span className="font-medium">Not into</span>
        <input
          value={notInto}
          onChange={(e) => setNotInto(e.target.value)}
          placeholder="Comma separated, e.g. sports games, theatre"
          className={field}
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">Open to</legend>
        {(
          [
            ["weeknights", "Weeknight plans"],
            ["weekends", "Weekend plans"],
            ["outOfTownTrips", "Out-of-town trips"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 accent-accent-deep"
              checked={card.openTo[key]}
              onChange={(e) => setCard({ ...card, openTo: { ...card.openTo, [key]: e.target.checked } })}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <div className="flex flex-col items-start gap-2">
        <button
          disabled={approving}
          className="rounded-full px-5 py-3 bg-accent font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
        >
          {approving ? "Saving…" : approved ? "Save changes" : "Approve my Friend Card"}
        </button>
        {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      </div>
    </form>
  );
}
