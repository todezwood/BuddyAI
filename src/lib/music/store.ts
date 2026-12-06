import { and, eq, sql } from "drizzle-orm";
import { schema, type Db } from "@/lib/db";
import type { TasteArtist } from "./taste";

export async function saveSpotifyConnection(
  db: Db,
  userId: string,
  conn: { spotifyUserId: string; refreshToken: string; scopes: string | null },
) {
  await db
    .insert(schema.spotifyConnections)
    .values({ userId, ...conn })
    .onConflictDoUpdate({
      target: schema.spotifyConnections.userId,
      set: { ...conn, connectedAt: sql`now()` },
    });
}

export async function getSpotifyConnection(db: Db, userId: string) {
  const [row] = await db
    .select()
    .from(schema.spotifyConnections)
    .where(eq(schema.spotifyConnections.userId, userId));
  return row ?? null;
}

// The user's Spotify connection, but only the one made at `connectedAt`. A reconnect replaces
// the row with a new connectedAt, so work started under the old connection can't touch it.
function isConnection(userId: string, connectedAt: Date) {
  return and(
    eq(schema.spotifyConnections.userId, userId),
    // Postgres keeps microseconds; a JS Date only has milliseconds.
    sql`date_trunc('milliseconds', ${schema.spotifyConnections.connectedAt}) = ${connectedAt.toISOString()}::timestamptz`,
  );
}

// Spotify may rotate the refresh token on use. Save it only onto the connection it belongs to.
export async function updateSpotifyRefreshToken(db: Db, userId: string, connectedAt: Date, refreshToken: string) {
  await db.update(schema.spotifyConnections).set({ refreshToken }).where(isConnection(userId, connectedAt));
}

// Disconnecting forgets the token and the listening snapshot.
// With `onlyIfRefreshToken`, deletes only while that token is still the stored one, so a lookup
// whose token was rejected can't remove a connection another lookup just refreshed. Returns
// whether the connection was deleted.
export async function deleteSpotifyData(db: Db, userId: string, { onlyIfRefreshToken }: { onlyIfRefreshToken?: string } = {}) {
  const deleted = await db
    .delete(schema.spotifyConnections)
    .where(
      onlyIfRefreshToken === undefined
        ? eq(schema.spotifyConnections.userId, userId)
        : and(
            eq(schema.spotifyConnections.userId, userId),
            eq(schema.spotifyConnections.refreshToken, onlyIfRefreshToken),
          ),
    )
    .returning({ userId: schema.spotifyConnections.userId });
  if (onlyIfRefreshToken !== undefined && deleted.length === 0) return false;
  await db.delete(schema.musicTaste).where(eq(schema.musicTaste.userId, userId));
  return true;
}

// Forget one specific connection, holding the exact token Spotify just rejected. If the user
// reconnected (new connectedAt) or another refresh already saved a rotated token, the row has
// moved on and is left alone. Returns whether anything was deleted.
export async function deleteSpotifyConnectionIfCurrent(
  db: Db,
  userId: string,
  connectedAt: Date,
  rejectedRefreshToken: string,
) {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(schema.spotifyConnections)
      .where(and(isConnection(userId, connectedAt), eq(schema.spotifyConnections.refreshToken, rejectedRefreshToken)))
      .returning({ userId: schema.spotifyConnections.userId });
    if (!deleted.length) return false;
    // The artists go too, unless a new connection has appeared meanwhile and owns them now.
    await tx
      .delete(schema.musicTaste)
      .where(
        and(
          eq(schema.musicTaste.userId, userId),
          sql`not exists (select 1 from ${schema.spotifyConnections} where ${schema.spotifyConnections.userId} = ${userId})`,
        ),
      );
    return true;
  });
}

export async function saveMusicTaste(db: Db, userId: string, artists: TasteArtist[]) {
  await db
    .insert(schema.musicTaste)
    .values({ userId, artists })
    .onConflictDoUpdate({
      target: schema.musicTaste.userId,
      set: { artists, fetchedAt: sql`now()` },
    });
}

// Only the owner's agent may read this (like the Full Profile).
export async function getMusicTaste(
  db: Db,
  userId: string,
): Promise<{ artists: TasteArtist[]; fetchedAt: Date } | null> {
  const [row] = await db
    .select({ artists: schema.musicTaste.artists, fetchedAt: schema.musicTaste.fetchedAt })
    .from(schema.musicTaste)
    .where(eq(schema.musicTaste.userId, userId));
  return row ?? null;
}
