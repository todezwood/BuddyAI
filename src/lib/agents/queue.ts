import { and, eq, sql } from "drizzle-orm";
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
    RETURNING id`);
  const id = rows<{ id: string }>(result)[0]?.id;
  if (!id) return null;
  const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.id, id));
  return task ?? null;
}

// Tasks whose last allowed attempt died without reporting back: marked failed and returned, so
// the caller can run the same give-up step as for a reported failure.
export async function reapExhausted(db: Db, now: Date): Promise<Task[]> {
  const result = await db.execute(sql`
    UPDATE agent_tasks SET status = 'failed', locked_until = NULL, last_error = 'lease expired on final attempt'
    WHERE id IN (
      SELECT id FROM agent_tasks
      WHERE status = 'running' AND locked_until < ${now.toISOString()}::timestamptz AND attempts >= ${MAX_ATTEMPTS}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  const ids = rows<{ id: string }>(result).map((r) => r.id);
  const reaped: Task[] = [];
  for (const id of ids) {
    const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.id, id));
    if (task) reaped.push(task);
  }
  return reaped;
}

function owned(task: Task) {
  return and(eq(schema.agentTasks.id, task.id), eq(schema.agentTasks.status, "running"), eq(schema.agentTasks.claimToken, task.claimToken!));
}

// False when this run no longer owns the task (its lease expired and another run took it).
export async function complete(db: Db, task: Task) {
  const done = await db.update(schema.agentTasks).set({ status: "done", lockedUntil: null }).where(owned(task)).returning({ id: schema.agentTasks.id });
  return done.length > 0;
}

// Retries with backoff, or gives up after MAX_ATTEMPTS. "gave_up" means the caller should run
// the give-up step; "lost" means another run owns the task now and this one must do nothing.
export async function fail(db: Db, task: Task, error: unknown, now: Date): Promise<"retry" | "gave_up" | "lost"> {
  const lastError = String(error instanceof Error ? error.message : error).slice(0, 500);
  if (task.attempts >= MAX_ATTEMPTS) {
    const failed = await db.update(schema.agentTasks).set({ status: "failed", lockedUntil: null, lastError }).where(owned(task)).returning({ id: schema.agentTasks.id });
    return failed.length ? "gave_up" : "lost";
  }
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
