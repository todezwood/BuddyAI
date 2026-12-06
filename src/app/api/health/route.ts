import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";

// Anyone can call this, so it queries the database at most once every few seconds per instance
// and every caller in between shares that answer. A flood of checks can't crowd signed-in
// people out of the connection pool.
const FRESH_MS = 5_000;
let last: { at: number; ok: Promise<boolean> } | undefined;

function check(): Promise<boolean> {
  const now = Date.now();
  if (last && now - last.at < FRESH_MS) return last.ok;
  const ok = db.execute(sql`select 1`).then(
    () => true,
    (error) => {
      logError("db", "health check failed", error);
      return false;
    },
  );
  last = { at: now, ok };
  return ok;
}

// For uptime checks: 200 when the server can reach its database, 503 when it can't. Says
// nothing else.
export async function GET() {
  await connection();
  const ok = await check();
  return Response.json({ ok }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
