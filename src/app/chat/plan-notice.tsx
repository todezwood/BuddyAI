"use client";

import { useState } from "react";
import type { PlanView } from "@/lib/agents/store";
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

// One thing Buddy surfaced about a plan with friends. The latest notice for a plan carries the
// plan card with its buttons; earlier ones are just Buddy's words.
export function PlanNotice({ notice, withCard, onPlan }: { notice: PlacedNotice; withCard: boolean; onPlan: (plan: PlanView) => void }) {
  return (
    <>
      <p className="w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-neutral-100 px-4 py-3 dark:bg-neutral-900">{notice.text}</p>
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
    <div className="flex max-w-[85%] flex-col gap-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex gap-4">
        {plan.event?.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={plan.event.coverUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
        ) : null}
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-medium">{plan.event?.title ?? plan.title}</p>
          <p className="text-sm text-neutral-500">
            {[plan.when, plan.event?.venue, price].filter(Boolean).join(" · ")}
          </p>
          {plan.others.length ? (
            <p className="text-sm text-neutral-500">With {plan.others.join(", ")}</p>
          ) : null}
          {plan.event ? (
            <a href={plan.event.url} target="_blank" rel="noreferrer" className="w-fit text-sm underline">
              {SOURCE_NAMES[plan.event.source] ?? "Details"} ↗
            </a>
          ) : null}
        </div>
      </div>

      {plan.why && plan.role === "invitee" ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {plan.organizerName}&apos;s Buddy: “{plan.why}”
        </p>
      ) : null}

      {plan.canRespond ? (
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={() => respond("accept")}
            className="rounded-full bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
          >
            Count me in
          </button>
          <button
            disabled={busy}
            onClick={() => respond("decline")}
            className="rounded-full border border-neutral-300 px-4 py-2 text-sm disabled:opacity-40 dark:border-neutral-700"
          >
            Not this time
          </button>
          {plan.canReopen ? (
            <button
              disabled={busy}
              onClick={() => respond("another_time")}
              className="rounded-full border border-neutral-300 px-4 py-2 text-sm disabled:opacity-40 dark:border-neutral-700"
            >
              Another time
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">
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
      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <button onClick={toggleThread} className="w-fit text-xs text-neutral-500 underline">
        {open ? "Hide" : "See how we worked this out"}
      </button>
      {open ? (
        <ol className="flex flex-col gap-1 border-l border-neutral-200 pl-3 text-xs text-neutral-500 dark:border-neutral-800">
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
              <span className="font-medium text-neutral-700 dark:text-neutral-300">{s.who}:</span> {s.text}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
