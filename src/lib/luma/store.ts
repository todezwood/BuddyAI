import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { LumaTokens } from "./oauth";

// Connecting (or reconnecting) replaces the whole grant, so nothing from an earlier grant survives.
export async function saveLumaConnection(db: Db, userId: string, tokens: LumaTokens) {
  await db
    .insert(schema.lumaConnections)
    .values({ userId, ...tokens })
    .onConflictDoUpdate({
      target: schema.lumaConnections.userId,
      set: { ...tokens, connectedAt: sql`now()` },
    });
}

// After a refresh. Only updates an existing row, so a refresh that finishes after the user
// disconnected can't bring the connection back. When Luma doesn't send a new refresh token,
// the stored one stays valid and is kept.
export async function updateLumaTokens(db: Db, userId: string, tokens: LumaTokens) {
  await db
    .update(schema.lumaConnections)
    .set({
      accessToken: tokens.accessToken,
      refreshToken: sql`coalesce(${tokens.refreshToken}, ${schema.lumaConnections.refreshToken})`,
      expiresAt: tokens.expiresAt,
      scope: sql`coalesce(${tokens.scope}, ${schema.lumaConnections.scope})`,
    })
    .where(eq(schema.lumaConnections.userId, userId));
}

export async function getLumaConnection(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(schema.lumaConnections)
    .where(eq(schema.lumaConnections.userId, userId));
  return row ?? null;
}

export async function deleteLumaConnection(db: Db, userId: string) {
  await db.delete(schema.lumaConnections).where(eq(schema.lumaConnections.userId, userId));
}

// Without a refresh token, an expired access token can't be renewed: only then does the user
// have to connect Luma again.
export function lumaNeedsReconnect(
  conn: { refreshToken: string | null; expiresAt: Date | null },
  now = new Date(),
): boolean {
  return !conn.refreshToken && conn.expiresAt !== null && conn.expiresAt.getTime() < now.getTime();
}
