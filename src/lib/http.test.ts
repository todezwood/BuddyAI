import { describe, expect, it } from "vitest";
import { readJson } from "./http";

function post(body: string, type = "application/json") {
  return new Request("http://localhost/api/x", { method: "POST", body, headers: { "Content-Type": type } });
}

describe("readJson", () => {
  it("parses a small JSON body", async () => {
    expect(await readJson(post('{"text":"hi"}'))).toEqual({ text: "hi" });
  });

  it("refuses bodies that are too big, not JSON, or not sent as JSON", async () => {
    expect(await readJson(post(JSON.stringify({ text: "x".repeat(20_000) })))).toBeNull();
    expect(await readJson(post("{not json"))).toBeNull();
    expect(await readJson(post('{"text":"hi"}', "text/plain"))).toBeNull();
  });
});
