"use client";

import { useState } from "react";
import type { PlanView } from "@/lib/agents/store";
import { BuddyAvatar, type BuddyPose } from "../_components/buddy-avatar";
import { formatPrice, SOURCE_NAMES } from "../_components/format";
import type { PlacedNotice } from "./use-plan-notices";

type Step = { at: string; who: string; text: string };

const STATUS_LABEL: Record<PlanView["status"], string | null> = {
  working: "Your Buddies are still working on this…",
  proposed: null,
  confirmed: "Locked in ✓",
  cancelled: "Fell through",
  expired: "Didn't come together",
};

// Buddy's face on a notice: a time to answer → found, locked in → happy, anything else → idle.
const POSE: Record<PlanView["status"], BuddyPose> = {
  working: "idle",
  proposed: "found",
  confirmed: "happy",
  cancelled: "idle",
  expired: "idle",
};

// One thing Buddy surfaced about a plan with friends. The latest notice for a plan carries the
// plan card with its buttons; earlier ones are just Buddy's words.
export function PlanNotice({ notice, withCard, onPlan }: { notice: PlacedNotice; withCard: boolean; onPlan: (plan: PlanView) => void }) {
  return (
    <>
      <div className="flex max-w-[85%] items-start gap-2">
        <BuddyAvatar pose={POSE[notice.plan?.status ?? "working"]} size={28} className="mt-1" />
        <p className="w-fit animate-pop-in whitespace-pre-wrap rounded-bubble rounded-tl-md bg-sunken px-4 py-3">{notice.text}</p>
      </div>
      {withCard && notice.plan ? <PlanCard plan={notice.plan} onPlan={onPlan} /> : null}
    </>
  );
}

function PlanCard({ plan, onPlan }: { plan: PlanView; onPlan: (plan: PlanView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [threadError, setThreadError] = useState(false);
  const [open, setOpen] = useState(false);
  const price = plan.event ? formatPrice(plan.event.priceCents) : null;
  const status = STATUS_LABEL[plan.status];

  async function respond(decision: "accept" | "decline" | "another_time") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/plans/${plan.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The proposal this card shows: if the time changed since, nothing is recorded.
        body: JSON.stringify({ decision, proposal: plan.proposal }),
      });
      if (!res.ok) throw new Error(await res.text());
      const { result, plan: updated } = (await res.json()) as { result: { kind: string }; plan: PlanView | null };
      if (updated) onPlan(updated);
      if (result.kind === "stale") setError("The time changed since this was shown. Here's the latest.");
      else if (result.kind === "expired") setError("This one ran out of time before you answered.");
      else if (result.kind === "cannot_reopen") setError("This one can't move to another time.");
    } catch {
      setError("That didn't go through. Try again?");
    } finally {
      setBusy(false);
    }
  }

  async function loadThread() {
    setThreadError(false);
    try {
      const res = await fetch(`/api/plans/${plan.id}/thread`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setSteps(((await res.json()) as { steps: Step[] }).steps);
    } catch {
      setThreadError(true);
    }
  }

  function toggleThread() {
    const next = !open;
    setOpen(next);
    if (next) void loadThread();
  }

  return (
    <div className="ml-9 flex max-w-[85%] animate-pop-in flex-col gap-3 rounded-card border border-line bg-surface p-4">
      {plan.origin === "scout" && plan.role === "organizer" ? (
        <p className="text-xs text-ink-muted">Your Buddy found this</p>
      ) : null}
      <div className="flex gap-4">
        {plan.event?.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={plan.event.coverUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">{plan.event?.title ?? plan.title}</p>
          <p className="text-sm text-ink-muted">
            {[plan.when, plan.event?.venue, price].filter(Boolean).join(" · ")}
          </p>
          {plan.others.length ? (
            <p className="text-sm text-ink-muted">With {plan.others.join(", ")}</p>
          ) : null}
          {plan.event ? (
            <a href={plan.event.url} target="_blank" rel="noreferrer" className="w-fit text-sm text-accent-deep underline underline-offset-2">
              {SOURCE_NAMES[plan.event.source] ?? "Details"} ↗
            </a>
          ) : null}
        </div>
      </div>

      {plan.why && plan.role === "invitee" ? (
        <p className="text-sm text-ink-muted">
          {plan.organizerName}&apos;s Buddy: “{plan.why}”
        </p>
      ) : null}

      {plan.canRespond ? (
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={() => respond("accept")}
            className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:bg-accent-hover active:scale-[0.97] disabled:opacity-40"
          >
            Count me in
          </button>
          <button
            disabled={busy}
            onClick={() => respond("decline")}
            className="rounded-full border border-line-strong bg-surface px-4 py-2 text-sm transition hover:bg-sunken active:scale-[0.97] disabled:opacity-40"
          >
            Not this time
          </button>
          {plan.canReopen ? (
            <button
              disabled={busy}
              onClick={() => respond("another_time")}
              className="rounded-full border border-line-strong bg-surface px-4 py-2 text-sm transition hover:bg-sunken active:scale-[0.97] disabled:opacity-40"
            >
              Another time
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">
          {plan.myStatus === "declined"
            ? "You passed on this one."
            : !plan.attending && (plan.status === "proposed" || plan.status === "confirmed")
              ? // A yes to an earlier time doesn't carry over to this one.
                "The time they landed on didn't work for you."
              : plan.myStatus === "accepted" && plan.status === "proposed"
                ? "You're in. Waiting on the others…"
                : status}
        </p>
      )}
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <button onClick={toggleThread} className="w-fit text-xs text-ink-muted underline underline-offset-2">
        {open ? "Hide" : "See how we worked this out"}
      </button>
      {open ? (
        <ol className="flex flex-col gap-1 border-l-2 border-line pl-3 text-xs text-ink-muted">
          {threadError ? (
            <li>
              Couldn&apos;t load this.{" "}
              <button onClick={() => void loadThread()} className="underline">
                Try again
              </button>
            </li>
          ) : steps === null ? (
            <li>Loading…</li>
          ) : null}
          {steps?.map((s, i) => (
            <li key={i}>
              <span className="font-medium text-ink">{s.who}:</span> {s.text}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
