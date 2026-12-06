import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";

// Anyone can call this, so each instance runs one database check at a time and reuses a finished
// answer for a few seconds. A flood of checks can't crowd signed-in people out of the pool.
const FRESH_MS = 5_000;
let last: { settledAt: number; ok: boolean } | undefined;
// The check in flight. `answer` gives up after FRESH_MS, so callers never wait on a hung query;
// the query itself stays marked as running until it settles, so no second one starts.
let running: { startedAt: number; answer: Promise<boolean> } | undefined;

function check(): Promise<boolean> {
  if (running) {
    // Older than the deadline means hung: answer at once without waiting on it.
    return Date.now() - running.startedAt < FRESH_MS ? running.answer : Promise.resolve(false);
  }
  if (last && Date.now() - last.settledAt < FRESH_MS) return Promise.resolve(last.ok);
  const query = db.execute(sql`select 1`).then(
    () => true,
    (error) => {
      logError("db", "health check failed", error);
      return false;
    },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), FRESH_MS);
  });
  running = { startedAt: Date.now(), answer: Promise.race([query, slow]) };
  void query.then((ok) => {
    clearTimeout(timer);
    last = { settledAt: Date.now(), ok };
    running = undefined;
  });
  return running.answer;
}

// For uptime checks: 200 when the server can reach its database, 503 when it doesn't answer
// within a few seconds. Says nothing else.
export async function GET() {
  await connection();
  const ok = await check();
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
