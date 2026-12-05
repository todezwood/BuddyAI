import { describe, expect, it } from "vitest";
import { createTestDb, schema } from "@/lib/db";
import { deleteLumaConnection, getLumaConnection, saveLumaTokens } from "./store";

async function setup() {
  const db = await createTestDb();
  const [user] = await db.insert(schema.users).values({ email: "a@example.com", name: "Alex" }).returning();
  return { db, userId: user.id };
}

const first = { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: new Date(), scope: "read" };

describe("Luma connection store", () => {
  it("saves the tokens from connecting", async () => {
    const { db, userId } = await setup();
    await saveLumaTokens(db, userId, first);
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-1");
    expect(conn?.refreshToken).toBe("refresh-1");
  });

  it("keeps the rotated refresh token when Luma sends a new one", async () => {
    const { db, userId } = await setup();
    await saveLumaTokens(db, userId, first);
    await saveLumaTokens(db, userId, { ...first, accessToken: "access-2", refreshToken: "refresh-2" });
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-2");
    expect(conn?.refreshToken).toBe("refresh-2");
  });

  it("keeps the old refresh token and scope when a refresh doesn't return them", async () => {
    const { db, userId } = await setup();
    await saveLumaTokens(db, userId, first);
    await saveLumaTokens(db, userId, { accessToken: "access-2", refreshToken: null, expiresAt: null, scope: null });
    const conn = await getLumaConnection(db, userId);
    expect(conn?.accessToken).toBe("access-2");
    expect(conn?.refreshToken).toBe("refresh-1");
    expect(conn?.scope).toBe("read");
  });

  it("forgets everything on disconnect", async () => {
    const { db, userId } = await setup();
    await saveLumaTokens(db, userId, first);
    await deleteLumaConnection(db, userId);
    expect(await getLumaConnection(db, userId)).toBeNull();
  });
});
