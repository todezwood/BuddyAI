import type { Db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { expireStale, finalize, finalizeFailed, tally } from "./coordinator";
import type { AgentDeps } from "./deps";
import { bid, bidFailed } from "./participant";
import { claim, complete, fail, reapExhausted, type Task } from "./queue";
import { surface, type SurfaceKind } from "./surface";

// Runs queued agent steps. Called from requests (the chat's notice poll, the cron tick, and
// after() when work is enqueued): on Replit Autoscale only an incoming request gets CPU, so
// there is no always-on worker. Each call works until its deadline, then leaves the rest.

async function run(db: Db, deps: AgentDeps, task: Task) {
  const payload = task.payload as Record<string, unknown>;
  switch (task.kind) {
    case "bid":
      return bid(db, deps, task.planId!, task.userId!, Number(payload.round));
    case "tally":
      return tally(db, deps, task.planId!);
    case "surface":
      return surface(db, deps, task.planId!, task.userId!, payload.kind as SurfaceKind, {
        seq: Number(payload.seq ?? 0),
        calendarWritten: payload.calendarWritten as boolean | undefined,
      });
    case "finalize":
      return finalize(db, deps, task.planId!);
    case "scout": {
      const { scout } = await import("./scout");
      return scout(db, deps, task.userId!);
    }
  }
}

async function gaveUp(db: Db, deps: AgentDeps, task: Task) {
  const payload = task.payload as Record<string, unknown>;
  if (task.kind === "bid" && task.planId && task.userId) await bidFailed(db, task.planId, task.userId, Number(payload.round));
  if (task.kind === "finalize" && task.planId) await finalizeFailed(db, deps, task.planId);
}

export async function drain(db: Db, deps: AgentDeps, opts: { limit?: number; deadlineMs?: number } = {}) {
  const limit = opts.limit ?? 20;
  const stopAt = Date.now() + (opts.deadlineMs ?? 8000);
  // Tasks whose last attempt died without reporting back get the same give-up step.
  for (const task of await reapExhausted(db, deps.now())) {
    logError("agents", "task lease expired on final attempt", null, { task: task.id, kind: task.kind, plan: task.planId });
    await gaveUp(db, deps, task);
  }
  let ran = 0;
  while (ran < limit && Date.now() < stopAt) {
    const task = await claim(db, deps.now());
    if (!task) break;
    ran++;
    try {
      await run(db, deps, task);
      if (!(await complete(db, task))) log("agents", "task taken over", { task: task.id, kind: task.kind });
    } catch (error) {
      logError("agents", "task failed", error, { task: task.id, kind: task.kind, plan: task.planId, attempt: task.attempts });
      const outcome = await fail(db, task, error, deps.now());
      if (outcome === "gave_up") await gaveUp(db, deps, task);
      else if (outcome === "lost") log("agents", "task taken over", { task: task.id, kind: task.kind });
    }
  }
  if (ran) log("agents", "drained", { ran });
  return ran;
}

export async function tick(db: Db, deps: AgentDeps, opts: { deadlineMs?: number } = {}) {
  const expired = await expireStale(db, deps);
  const ran = await drain(db, deps, { limit: 100, deadlineMs: opts.deadlineMs ?? 45_000 });
  return { expired, ran };
}
