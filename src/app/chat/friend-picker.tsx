"use client";

import { useRef, useState } from "react";
import type { DraftPerson } from "@/lib/db/schema";
import type { PickerView } from "@/lib/chat/types";
import { friendColor } from "../_components/friend-color";

// A plan card: exactly who Buddy would ask, waiting for the user to confirm. Nothing reaches a
// friend's Buddy until Send is tapped here (or the user says yes and Buddy sends it). The user can
// remove someone, add a friend, or pick between two people with the same name.

const HOW: Record<DraftPerson["how"], (p: DraftPerson) => string | null> = {
  exact: () => null,
  close: (p) => `you said “${p.asked}”`,
  mentioned: () => "you mentioned them",
  picked: () => "Buddy's pick",
};

function Avatar({ id, name }: { id: string; name: string }) {
  return (
    <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-ink ${friendColor(id).fill}`}>
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function names(list: string[]) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

export function FriendPicker({ picker, onChange }: { picker: PickerView; onChange: (picker: PickerView) => void }) {
  const [selected, setSelected] = useState<string[]>(() => picker.people.map((p) => p.userId));
  // For each name that fits several friends, the one the user picked ("" = neither).
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // The card's own copy: saving an answer clears the question on the server, and a failed send
  // hands back that saved card, but the user must still see (and can change) who they picked.
  const [questions] = useState(picker.questions);
  const [adding, setAdding] = useState(picker.empty !== null && picker.people.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Card edits are saved one after another, in order, so a "yes" in chat sends what the card shows.
  const saving = useRef<Promise<void>>(Promise.resolve());
  const nameOf = (id: string) => picker.invitable.find((f) => f.userId === id)?.name ?? picker.people.find((p) => p.userId === id)?.name ?? "";
  const chosen = [...new Set([...selected, ...Object.values(answers).filter(Boolean)])];
  const open = questions.filter((q) => !(q.asked in answers));
  const tooMany = chosen.length > picker.maxInvites;
  const canSend = picker.state === "pending" && picker.canRetry && chosen.length > 0 && !tooMany && open.length === 0 && !busy;

  async function call(path: "send" | "cancel", body?: object) {
    setBusy(true);
    setError(null);
    try {
      await saving.current;
      const res = await fetch(`/api/plans/drafts/${picker.id}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { picker: PickerView; error?: string | null };
      onChange(data.picker);
      if (data.error) setError(data.error);
    } catch {
      setError("That didn't go through. Try again?");
    } finally {
      setBusy(false);
    }
  }

  const send = (fix?: "even_if_busy" | "ask_again") =>
    call("send", { friendIds: chosen, evenIfBusy: fix === "even_if_busy" || undefined, askAgain: fix === "ask_again" || undefined });

  function save(nextSelected: string[], nextAnswers: Record<string, string>) {
    const body = JSON.stringify({
      friendIds: [...new Set([...nextSelected, ...Object.values(nextAnswers).filter(Boolean)])],
      answered: Object.keys(nextAnswers),
    });
    saving.current = saving.current.then(async () => {
      try {
        const res = await fetch(`/api/plans/drafts/${picker.id}/select`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setError("Couldn't save that change. Tap Send instead of replying yes.");
      }
    });
  }

  const toggle = (id: string) => {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setSelected(next);
    save(next, answers);
  };

  const answer = (asked: string, userId: string) => {
    const next = { ...answers, [asked]: userId };
    setAnswers(next);
    save(selected, next);
  };

  if (picker.state !== "pending") {
    const sentTo = picker.people.map((p) => p.name);
    const line =
      picker.state === "sent"
        ? picker.outcome?.text || `Sent to ${names(sentTo)}.`
        : picker.state === "cancelled"
          ? "Cancelled. Nothing was sent."
          : picker.state === "replaced"
            ? "Replaced by a newer card."
            : "This card timed out. Ask Buddy again if you still want to go.";
    return (
      <div className="ml-9 flex max-w-[85%] animate-pop-in flex-col gap-1 rounded-card border border-line bg-surface p-4">
        <p className="font-medium">{picker.title}</p>
        {picker.state === "sent" && sentTo.length ? <p className="text-sm text-ink-muted">With {names(sentTo)}</p> : null}
        <p className="text-sm text-ink-muted">{line}</p>
      </div>
    );
  }

  const others = picker.invitable.filter((f) => !chosen.includes(f.userId));
  const people = selected.map((id) => picker.people.find((p) => p.userId === id) ?? { userId: id, name: nameOf(id), how: "exact" as const });

  return (
    <div className="ml-9 flex max-w-[85%] animate-pop-in flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <div>
        <p className="text-xs text-ink-muted">Who should I ask?</p>
        <p className="font-medium">{picker.title}</p>
      </div>

      {picker.empty === "no_fit" && !chosen.length ? (
        <p className="text-sm text-ink-muted">I didn&apos;t spot an obvious fit. Tap who you&apos;d like to ask.</p>
      ) : null}
      {picker.unknown.length ? (
        <p className="text-sm text-ink-muted">
          {names(picker.unknown.map((n) => `“${n}”`))} {picker.unknown.length === 1 ? "isn't" : "aren't"} on Buddy yet.{" "}
          <a href="/friends" className="text-accent-deep underline underline-offset-2">
            Add a friend
          </a>
        </p>
      ) : null}

      {people.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="Friends to ask">
          {people.map((p) => {
            const note = HOW[p.how](p);
            return (
              <li key={p.userId}>
                <button
                  type="button"
                  onClick={() => toggle(p.userId)}
                  disabled={busy}
                  aria-label={`Remove ${p.name}`}
                  className="flex items-center gap-2 rounded-full border border-line-strong bg-canvas py-1 pl-1 pr-3 text-sm transition hover:bg-accent-tint active:scale-[0.97]"
                >
                  <Avatar id={p.userId} name={p.name} />
                  <span className="flex flex-col items-start leading-tight">
                    <span>{p.name}</span>
                    {note ? <span className="text-xs text-ink-muted">{note}</span> : null}
                  </span>
                  <span aria-hidden className="text-ink-muted">
                    ×
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {questions.map((q) => (
        <div key={q.asked} className="flex flex-col gap-2">
          <p className="text-sm">Which {q.asked}?</p>
          <div className="flex flex-wrap gap-2">
            {[...q.options, { userId: "", name: "Neither" }].map((o) => {
              const on = answers[q.asked] === o.userId;
              return (
                <button
                  key={o.userId || "neither"}
                  type="button"
                  disabled={busy}
                  onClick={() => answer(q.asked, o.userId)}
                  aria-pressed={on}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm transition active:scale-[0.97] ${on ? "border-accent-deep bg-accent-tint" : "border-line-strong bg-canvas hover:bg-accent-tint"}`}
                >
                  {o.userId ? <Avatar id={o.userId} name={o.name} /> : null}
                  {o.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {others.length ? (
        adding ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-ink-muted">Add a friend:</p>
            <div className="flex flex-wrap gap-2">
              {others.map((f) => (
                <button
                  key={f.userId}
                  type="button"
                  disabled={busy}
                  onClick={() => toggle(f.userId)}
                  className="flex items-center gap-2 rounded-full border border-dashed border-line-strong py-1 pl-1 pr-3 text-sm transition hover:bg-accent-tint active:scale-[0.97]"
                >
                  <Avatar id={f.userId} name={f.name} />
                  {f.name}
                  <span aria-hidden className="text-ink-muted">
                    +
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="w-fit text-sm text-accent-deep underline underline-offset-2">
            + Add a friend
          </button>
        )
      ) : null}

      {picker.outcome && !picker.outcome.ok ? <p className="text-sm text-ink-muted">{picker.outcome.text}</p> : null}
      {tooMany ? <p className="text-sm text-ink-muted">Buddy can ask up to {picker.maxInvites} friends at once.</p> : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {picker.outcome?.fix && picker.canRetry ? (
          <button
            type="button"
            disabled={!canSend}
            onClick={() => void send(picker.outcome!.fix)}
            className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
          >
            {picker.outcome.fix === "even_if_busy" ? "Send anyway" : "Ask again"}
          </button>
        ) : (
          <button
            type="button"
            disabled={!canSend}
            onClick={() => void send()}
            className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
          >
            {chosen.length ? `Send to ${chosen.length === 1 ? nameOf(chosen[0]).split(" ")[0] : `${chosen.length} friends`}` : "Send"}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void call("cancel")}
          className="rounded-full border border-line-strong px-4 py-2 text-sm transition hover:bg-accent-tint active:scale-[0.97] disabled:opacity-40"
        >
          Cancel
        </button>
      </div>
      {!picker.canRetry ? <p className="text-xs text-ink-muted">Tried a few times already. Ask Buddy for a fresh card.</p> : null}
    </div>
  );
}
