"use client";

import { useEffect, useRef, useState } from "react";
import type { NoticeView, PlanView } from "@/lib/agents/store";

// A notice placed in the chat: `at` is how many chat items come before it.
export type PlacedNotice = NoticeView & { at: number };

const POLL_MS = 5000;

function merge(prev: PlacedNotice[], fresh: NoticeView[], position: number): PlacedNotice[] {
  const known = new Map(prev.map((n) => [n.id, n]));
  const next = prev.map((n) => {
    const update = fresh.find((f) => f.id === n.id);
    return update ? { ...update, at: n.at } : n;
  });
  for (const f of fresh) if (!known.has(f.id)) next.push({ ...f, at: position });
  return next;
}

// What the person's Buddy surfaced about plans with friends. Polls while the page is visible,
// one request at a time (a poll can take a while: it also moves the agent network forward).
export function usePlanNotices(initial: PlacedNotice[], itemCount: number) {
  const [notices, setNotices] = useState(initial);
  const count = useRef(itemCount);
  // Bumped on every local plan update: a poll that started before one is older than it.
  const updates = useRef(0);
  useEffect(() => {
    count.current = itemCount;
  }, [itemCount]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (document.visibilityState === "visible") {
        try {
          const startedAt = updates.current;
          const res = await fetch("/api/plans/notices", { cache: "no-store" });
          if (res.ok) {
            const { notices: fresh } = (await res.json()) as { notices: NoticeView[] };
            // Skip a result that may predate an answer just given here; the next poll has it.
            if (updates.current === startedAt) setNotices((prev) => merge(prev, fresh, count.current));
          }
        } catch {
          // Offline or a blip; try again next time.
        }
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    }
    timer = setTimeout(poll, 1500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  function updatePlan(plan: PlanView) {
    updates.current++;
    setNotices((prev) => prev.map((n) => (n.plan?.id === plan.id ? { ...n, plan } : n)));
  }
  return { notices, updatePlan };
}
