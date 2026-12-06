import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";

// Anyone can call this, so it queries the database at most once every few seconds per instance
// and every caller in between shares that answer. A flood of checks can't crowd signed-in
// people out of the connection pool.
const FRESH_MS = 5_000;
let last: { settledAt: number; ok: boolean } | undefined;
let pending: Promise<boolean> | undefined;

// A check still running is shared until it finishes, however long that takes, so a database that
// stops answering holds at most one pool connection here. A finished answer is reused for a few
// seconds.
function check(): Promise<boolean> {
  if (pending) return pending;
  if (last && Date.now() - last.settledAt < FRESH_MS) return Promise.resolve(last.ok);
  pending = db.execute(sql`select 1`).then(
    () => true,
    (error) => {
      logError("db", "health check failed", error);
      return false;
    },
  );
  void pending.then((ok) => {
    last = { settledAt: Date.now(), ok };
    pending = undefined;
  });
  return pending;
}

// For uptime checks: 200 when the server can reach its database, 503 when it can't. Says
// nothing else.
export async function GET() {
  await connection();
  // A database that doesn't answer within a few seconds counts as down.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), FRESH_MS);
  });
  const ok = await Promise.race([check(), slow]).finally(() => clearTimeout(timer));
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
