import "server-only";
import { sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import { allow } from "@/lib/rate-limit";

export type UsageKind = "chat" | "onboarding";

// Each counted request is one Claude-backed round (a chat round can take several model calls).
// Far above what a person chatting uses in a day; they only stop a script or a stuck client.
export const DAILY_LIMITS: Record<UsageKind, number> = { chat: 150, onboarding: 80 };
// Short bursts, per server instance: more than this in a minute isn't someone typing.
const PER_MINUTE: Record<UsageKind, number> = { chat: 10, onboarding: 20 };

export const LIMIT_MESSAGES = {
  burst: "You're sending messages faster than I can keep up. Give me a minute, then try again.",
  daily: "That's all the chatting I can do for today. Let's pick this up tomorrow.",
} as const;

// Counts one request for this user, in the database so the daily limit holds across server
// instances. Returns which limit was hit, or null when the request may go ahead. A refused
// request still counts toward the day, so retrying in a loop doesn't help.
export async function takeQuota(db: Db, userId: string, kind: UsageKind, now = new Date()) {
  if (!allow(`${kind}:${userId}`, PER_MINUTE[kind], 60_000, now.getTime())) return "burst" as const;
  const day = now.toISOString().slice(0, 10);
  const [row] = await db
    .insert(schema.usageCounters)
    .values({ userId, kind, day, count: 1 })
    .onConflictDoUpdate({
      target: [schema.usageCounters.userId, schema.usageCounters.kind, schema.usageCounters.day],
      set: { count: sql`${schema.usageCounters.count} + 1` },
    })
    .returning({ count: schema.usageCounters.count });
  return row.count > DAILY_LIMITS[kind] ? ("daily" as const) : null;
}

export function limitResponse(limit: "burst" | "daily") {
  return new Response(LIMIT_MESSAGES[limit], {
    status: 429,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...(limit === "burst" ? { "Retry-After": "60" } : {}) },
  });
}
