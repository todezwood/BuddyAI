import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "./log";

describe("log", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps a newline in a value from starting a second record", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("auth", "Google consent not given", { error: "access_denied\n[auth] signed in user=x" });
    const line = spy.mock.calls[0][0] as string;
    expect(line.split("\n")).toHaveLength(1);
    expect(line).toBe('[auth] Google consent not given error="access_denied\\n[auth] signed in user=x"');
  });

  it("leaves ordinary values readable", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("luma", "search", { user: "u1", results: 3 });
    expect(spy.mock.calls[0][0]).toBe("[luma] search user=u1 results=3");
  });
});
