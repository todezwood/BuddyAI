import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { LumaTokens } from "./oauth";

// When Luma doesn't send a new refresh token, the stored one stays valid and is kept.
export async function saveLumaTokens(db: Db, userId: string, tokens: LumaTokens) {
  await db
    .insert(schema.lumaConnections)
    .values({ userId, ...tokens })
    .onConflictDoUpdate({
      target: schema.lumaConnections.userId,
      set: {
        accessToken: tokens.accessToken,
        refreshToken: sql`coalesce(${tokens.refreshToken}, ${schema.lumaConnections.refreshToken})`,
        expiresAt: tokens.expiresAt,
        scope: sql`coalesce(${tokens.scope}, ${schema.lumaConnections.scope})`,
      },
    });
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
