import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import {
  deleteSpotifyConnectionIfCurrent,
  getMusicTaste,
  getSpotifyConnection,
  saveMusicTaste,
  saveSpotifyConnection,
  updateSpotifyRefreshToken,
} from "./store";

async function setup() {
  const db = await createTestDb();
  const [user] = await db.insert(schema.users).values({ email: "alex@example.com", name: "Alex" }).returning();
  await saveSpotifyConnection(db, user.id, { spotifyUserId: "s1", refreshToken: "old", scopes: null });
  await saveMusicTaste(db, user.id, [
    { spotifyId: "a", name: "Artist", imageUrl: null, genres: [], weight: 1, sources: [] },
  ]);
  return { db, userId: user.id };
}

describe("deleteSpotifyConnectionIfCurrent", () => {
  it("deletes the connection it was read from, with its artists", async () => {
    const { db, userId } = await setup();
    // connectedAt comes back from the database rounded to milliseconds.
    const conn = (await getSpotifyConnection(db, userId))!;
    expect(await deleteSpotifyConnectionIfCurrent(db, userId, conn.connectedAt, "old")).toBe(true);
    expect(await getSpotifyConnection(db, userId)).toBeNull();
    expect(await getMusicTaste(db, userId)).toBeNull();
  });

  it("leaves a connection made after the rejected one alone", async () => {
    const { db, userId } = await setup();
    const old = (await getSpotifyConnection(db, userId))!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveSpotifyConnection(db, userId, { spotifyUserId: "s1", refreshToken: "new", scopes: null });

    expect(await deleteSpotifyConnectionIfCurrent(db, userId, old.connectedAt, "old")).toBe(false);
    expect((await getSpotifyConnection(db, userId))?.refreshToken).toBe("new");
    expect(await getMusicTaste(db, userId)).not.toBeNull();
  });
});

describe("deleteSpotifyConnectionIfCurrent after a rotation", () => {
  it("keeps the connection when a parallel refresh already saved a new token", async () => {
    const { db, userId } = await setup();
    const conn = (await getSpotifyConnection(db, userId))!;
    await updateSpotifyRefreshToken(db, userId, conn.connectedAt, "rotated");
    expect(await deleteSpotifyConnectionIfCurrent(db, userId, conn.connectedAt, "old")).toBe(false);
    expect((await getSpotifyConnection(db, userId))?.refreshToken).toBe("rotated");
    expect(await getMusicTaste(db, userId)).not.toBeNull();
  });
});

describe("updateSpotifyRefreshToken", () => {
  it("saves a rotated token only onto the connection it came from", async () => {
    const { db, userId } = await setup();
    const old = (await getSpotifyConnection(db, userId))!;
    await updateSpotifyRefreshToken(db, userId, old.connectedAt, "rotated");
    expect((await getSpotifyConnection(db, userId))?.refreshToken).toBe("rotated");

    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveSpotifyConnection(db, userId, { spotifyUserId: "s2", refreshToken: "new-account", scopes: null });
    await updateSpotifyRefreshToken(db, userId, old.connectedAt, "late-from-old-account");
    expect((await getSpotifyConnection(db, userId))?.refreshToken).toBe("new-account");
  });
});
