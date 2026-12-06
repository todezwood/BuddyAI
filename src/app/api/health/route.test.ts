import { afterEach, describe, expect, it, vi } from "vitest";

let queries = 0;
let answer: () => Promise<unknown> = async () => [];
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({
  db: {
    execute: () => {
      queries++;
      return answer();
    },
  },
}));
vi.mock("@/lib/log", () => ({ logError: () => {} }));

afterEach(() => vi.useRealTimers());

describe("health check", () => {
  it("answers 503 when the database hangs, and keeps only one query waiting", async () => {
    vi.useFakeTimers();
    const { GET } = await import("./route");
    answer = () => new Promise(() => {});
    const replies = [GET(), GET(), GET()];
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await Promise.all(replies)).map((r) => r.status)).toEqual([503, 503, 503]);
    // Later checks share the hung query rather than taking more pool connections.
    const later = GET();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await later).status).toBe(503);
    expect(queries).toBe(1);
  });
});
