import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";

// A durable task queue in Postgres. Each agent step is one row; any server instance can claim
// any row with FOR UPDATE SKIP LOCKED, so work spreads across instances and survives restarts:
// a run that dies mid-task is claimed again once its lock expires.

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Exec = Db | Tx;
export type TaskKind = (typeof schema.agentTasks.$inferSelect)["kind"];
export type Task = typeof schema.agentTasks.$inferSelect;

export const MAX_ATTEMPTS = 3;
const LOCK_MS = 3 * 60 * 1000;
const READY_NOW = new Date(0);

export async function enqueue(
  exec: Exec,
  task: {
    kind: TaskKind;
    userId?: string | null;
    planId?: string | null;
    payload?: Record<string, unknown>;
    dedupeKey?: string;
    runAfter?: Date;
  },
) {
  await exec
    .insert(schema.agentTasks)
    .values({
      kind: task.kind,
      userId: task.userId ?? null,
      planId: task.planId ?? null,
      payload: task.payload ?? {},
      dedupeKey: task.dedupeKey ?? null,
      // No runAfter means "as soon as possible", whatever clock the caller runs on.
      runAfter: task.runAfter ?? READY_NOW,
    })
    // A duplicate of a task that's still waiting merges into it, keeping the earlier start.
    .onConflictDoUpdate({
      target: schema.agentTasks.dedupeKey,
      targetWhere: sql`status = 'queued'`,
      set: { runAfter: sql`least(${schema.agentTasks.runAfter}, excluded.run_after)` },
    });
}

// Claims the next ready task (or one whose run died), or null when there's nothing to do.
export async function claim(db: Db, now: Date): Promise<Task | null> {
  const at = now.toISOString();
  const lockedUntil = new Date(now.getTime() + LOCK_MS).toISOString();
  const result = await db.execute<{ id: string }>(sql`
    UPDATE agent_tasks
    SET status = 'running', attempts = attempts + 1, locked_until = ${lockedUntil}::timestamptz
    WHERE id = (
      SELECT id FROM agent_tasks
      WHERE (status = 'queued' AND run_after <= ${at}::timestamptz)
         OR (status = 'running' AND locked_until < ${at}::timestamptz)
      ORDER BY run_after, created_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  const id = (result as unknown as { rows: { id: string }[] }).rows[0]?.id;
  if (!id) return null;
  const [task] = await db.select().from(schema.agentTasks).where(eq(schema.agentTasks.id, id));
  return task ?? null;
}

export async function complete(db: Db, id: string) {
  await db.update(schema.agentTasks).set({ status: "done", lockedUntil: null }).where(eq(schema.agentTasks.id, id));
}

// Retries with backoff, or gives up after MAX_ATTEMPTS. Returns true when it gave up.
export async function fail(db: Db, task: Task, error: unknown, now: Date): Promise<boolean> {
  const lastError = String(error instanceof Error ? error.message : error).slice(0, 500);
  if (task.attempts >= MAX_ATTEMPTS) {
    await db.update(schema.agentTasks).set({ status: "failed", lockedUntil: null, lastError }).where(eq(schema.agentTasks.id, task.id));
    return true;
  }
  const runAfter = new Date(now.getTime() + 15_000 * 2 ** (task.attempts - 1));
  try {
    await db
      .update(schema.agentTasks)
      .set({ status: "queued", lockedUntil: null, lastError, runAfter })
      .where(eq(schema.agentTasks.id, task.id));
  } catch {
    // An identical task was queued meanwhile and will do this work; retire this one.
    await db.update(schema.agentTasks).set({ status: "done", lockedUntil: null, lastError }).where(eq(schema.agentTasks.id, task.id));
  }
  return false;
}
