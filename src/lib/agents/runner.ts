import type { Db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { expireStale, finalize, tally } from "./coordinator";
import type { AgentDeps } from "./deps";
import { bid, bidFailed } from "./participant";
import { claim, complete, fail, type Task } from "./queue";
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
        round: Number(payload.round ?? 0),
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

async function gaveUp(db: Db, task: Task) {
  if (task.kind === "bid" && task.planId && task.userId) await bidFailed(db, task.planId, task.userId);
}

export async function drain(db: Db, deps: AgentDeps, opts: { limit?: number; deadlineMs?: number } = {}) {
  const limit = opts.limit ?? 20;
  const stopAt = Date.now() + (opts.deadlineMs ?? 8000);
  let ran = 0;
  while (ran < limit && Date.now() < stopAt) {
    const task = await claim(db, deps.now());
    if (!task) break;
    ran++;
    try {
      await run(db, deps, task);
      await complete(db, task.id);
    } catch (error) {
      logError("agents", "task failed", error, { task: task.id, kind: task.kind, plan: task.planId, attempt: task.attempts });
      if (await fail(db, task, error, deps.now())) await gaveUp(db, task);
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
