import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import {
  deleteLumaConnection,
  getLumaConnection,
  lumaNeedsReconnect,
  saveLumaConnection,
  updateLumaTokens,
} from "./store";

async function setup() {
  const db = await createTestDb();
  const [user] = await db.insert(schema.users).values({ email: "a@example.com", name: "Alex" }).returning();
  return { db, userId: user.id };
}

const first = { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: new Date(), scope: "read" };

describe("Luma connection store", () => {
  it("saves the tokens from connecting", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-1");
    expect(conn?.refreshToken).toBe("refresh-1");
  });

  it("keeps the rotated refresh token when Luma sends a new one", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    await updateLumaTokens(db, userId, { ...first, accessToken: "access-2", refreshToken: "refresh-2" });
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-2");
    expect(conn?.refreshToken).toBe("refresh-2");
  });

  it("keeps the old refresh token and scope when a refresh doesn't return them", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    await updateLumaTokens(db, userId, { accessToken: "access-2", refreshToken: null, expiresAt: null, scope: null });
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-2");
    expect(conn?.refreshToken).toBe("refresh-1");
    expect(conn?.scope).toBe("read");
  });

  it("drops the old grant's refresh token on reconnect", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    await saveLumaConnection(db, userId, { accessToken: "access-new", refreshToken: null, expiresAt: null, scope: null });
    expect((await getLumaConnection(db, userId))?.refreshToken).toBeNull();
  });

  it("doesn't bring back a disconnected account when a refresh finishes late", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    await deleteLumaConnection(db, userId);
    await updateLumaTokens(db, userId, { ...first, accessToken: "access-2" });
    expect(await getLumaConnection(db, userId)).toBeNull();
  });

  it("forgets everything on disconnect", async () => {
    const { db, userId } = await setup();
    await saveLumaConnection(db, userId, first);
    await deleteLumaConnection(db, userId);
    expect(await getLumaConnection(db, userId)).toBeNull();
  });
});

describe("lumaNeedsReconnect", () => {
  const now = new Date("2026-12-05T12:00:00Z");
  const past = new Date("2026-12-05T11:00:00Z");
  const future = new Date("2026-12-05T13:00:00Z");

  it("is false while the connection can still renew itself", () => {
    expect(lumaNeedsReconnect({ refreshToken: "r", expiresAt: past }, now)).toBe(false);
    expect(lumaNeedsReconnect({ refreshToken: null, expiresAt: future }, now)).toBe(false);
    expect(lumaNeedsReconnect({ refreshToken: null, expiresAt: null }, now)).toBe(false);
  });

  it("is true once an access token without a refresh token has expired", () => {
    expect(lumaNeedsReconnect({ refreshToken: null, expiresAt: past }, now)).toBe(true);
  });
});
