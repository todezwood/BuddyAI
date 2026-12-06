import { and, eq, gte, lt, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";

// A durable task queue in Postgres. Each agent step is one row; any server instance can claim
// any row with FOR UPDATE SKIP LOCKED, so work spreads across instances and survives restarts:
// a run that dies mid-task is claimed again once its lease expires. Every claim gets a fresh
// token, and only the holder of the current token can complete or fail the task.

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Exec = Db | Tx;
export type TaskKind = (typeof schema.agentTasks.$inferSelect)["kind"];
export type Task = typeof schema.agentTasks.$inferSelect;

export const MAX_ATTEMPTS = 3;
const LOCK_MS = 3 * 60 * 1000;
const READY_NOW = new Date(0);
const UNIQUE_VIOLATION = "23505";

type NewTask = {
  kind: TaskKind;
  userId?: string | null;
  planId?: string | null;
  payload?: Record<string, unknown>;
  dedupeKey?: string;
  runAfter?: Date;
};

function values(task: NewTask) {
  return {
    kind: task.kind,
    userId: task.userId ?? null,
    planId: task.planId ?? null,
    payload: task.payload ?? {},
    dedupeKey: task.dedupeKey ?? null,
    // No runAfter means "as soon as possible", whatever clock the caller runs on.
    runAfter: task.runAfter ?? READY_NOW,
  };
}

export async function enqueue(exec: Exec, task: NewTask) {
  await exec
    .insert(schema.agentTasks)
    .values(values(task))
    // A duplicate of a task that's still waiting merges into it, keeping the earlier start.
    .onConflictDoUpdate({
      target: schema.agentTasks.dedupeKey,
      targetWhere: sql`status = 'queued'`,
      set: { runAfter: sql`least(${schema.agentTasks.runAfter}, excluded.run_after)` },
    });
}

// Scouts are once per key, ever (one per person per day), whatever state an earlier one is in.
export async function enqueueOnce(exec: Exec, task: NewTask & { kind: "scout"; dedupeKey: string }) {
  const inserted = await exec
    .insert(schema.agentTasks)
    .values(values(task))
    .onConflictDoNothing({ target: schema.agentTasks.dedupeKey, where: sql`kind = 'scout'` })
    .returning({ id: schema.agentTasks.id });
  return inserted.length > 0;
}

function rows<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

// Claims the next ready task (or one whose run died with attempts left), or null.
export async function claim(db: Db, now: Date): Promise<Task | null> {
  const at = now.toISOString();
  const lockedUntil = new Date(now.getTime() + LOCK_MS).toISOString();
  const result = await db.execute(sql`
    UPDATE agent_tasks
    SET status = 'running', attempts = attempts + 1, locked_until = ${lockedUntil}::timestamptz,
        claim_token = gen_random_uuid()
    WHERE id = (
      SELECT id FROM agent_tasks
      WHERE (status = 'queued' AND run_after <= ${at}::timestamptz)
         OR (status = 'running' AND locked_until < ${at}::timestamptz AND attempts < ${MAX_ATTEMPTS})
      ORDER BY run_after, created_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, claim_token`);
  const claimed = rows<{ id: string; claim_token: string }>(result)[0];
  if (!claimed) return null;
  const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.id, claimed.id));
  // The token this claim installed, whatever the row says by now.
  return task ? { ...task, claimToken: claimed.claim_token } : null;
}

// Tasks whose last allowed attempt died without reporting back. They stay running until the
// caller has run the give-up step and called markFailed, so a give-up that dies part way is
// found again by the next call.
export async function findExhausted(db: Db, now: Date, limit = 20): Promise<Task[]> {
  return db
    .select()
    .from(schema.agentTasks)
    .where(
      and(
        eq(schema.agentTasks.status, "running"),
        lt(schema.agentTasks.lockedUntil, now),
        gte(schema.agentTasks.attempts, MAX_ATTEMPTS),
      ),
    )
    .limit(limit);
}

function owned(task: Task) {
  return and(eq(schema.agentTasks.id, task.id), eq(schema.agentTasks.status, "running"), eq(schema.agentTasks.claimToken, task.claimToken!));
}

// False when this run no longer owns the task (its lease expired and another run took it).
export async function complete(db: Db, task: Task) {
  const done = await db.update(schema.agentTasks).set({ status: "done", lockedUntil: null }).where(owned(task)).returning({ id: schema.agentTasks.id });
  return done.length > 0;
}

function errorText(error: unknown) {
  return String(error instanceof Error ? error.message : error).slice(0, 500);
}

// Marks a task failed for good, once its give-up step has run. False if this run no longer owns it.
export async function markFailed(db: Db, task: Task, error: unknown) {
  const failed = await db
    .update(schema.agentTasks)
    .set({ status: "failed", lockedUntil: null, lastError: errorText(error) })
    .where(owned(task))
    .returning({ id: schema.agentTasks.id });
  return failed.length > 0;
}

// Retries with backoff. Out of attempts it returns "gave_up" and leaves the task running: the
// caller runs the give-up step, then markFailed. "lost" means another run owns the task now
// and this one must do nothing.
export async function fail(db: Db, task: Task, error: unknown, now: Date): Promise<"retry" | "gave_up" | "lost"> {
  const lastError = errorText(error);
  if (task.attempts >= MAX_ATTEMPTS) return "gave_up";
  const runAfter = new Date(now.getTime() + 15_000 * 2 ** (task.attempts - 1));
  try {
    const requeued = await db
      .update(schema.agentTasks)
      .set({ status: "queued", lockedUntil: null, lastError, runAfter })
      .where(owned(task))
      .returning({ id: schema.agentTasks.id });
    return requeued.length ? "retry" : "lost";
  } catch (updateError) {
    // Only an identical queued task can block the requeue; it will do this work, so retire
    // this row. Any other error propagates and the lease recovers the task later.
    const code = (updateError as { code?: string; cause?: { code?: string } }).code ?? (updateError as { cause?: { code?: string } }).cause?.code;
    if (code !== UNIQUE_VIOLATION) throw updateError;
    await db.update(schema.agentTasks).set({ status: "done", lockedUntil: null, lastError }).where(owned(task));
    return "retry";
  }
}
