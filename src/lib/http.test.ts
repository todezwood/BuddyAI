import { describe, expect, it } from "vitest";
import { MAX_MESSAGE_CHARS } from "@/lib/chat/types";
import { MAX_ANSWER_CHARS } from "@/lib/onboarding/interview";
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
    expect(await readJson(post('{"text":"hi"}', "application/json-patch+json"))).toBeNull();
  });

  it("accepts application/json in any case, with parameters", async () => {
    expect(await readJson(post('{"a":1}', "Application/JSON; charset=utf-8"))).toEqual({ a: 1 });
  });

  it("returns null when the upload breaks off", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"text":'));
        controller.error(new Error("connection reset"));
      },
    });
    const request = new Request("http://localhost/api/x", {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      duplex: "half",
    } as RequestInit);
    expect(await readJson(request)).toBeNull();
  });

  // The longest message the routes accept must fit, whatever it's written in: 3-byte characters,
  // emoji, and control characters JSON escapes to six bytes each.
  it.each(["界", "🎉", "\u0001"])("fits a maximum-length message of %j", async (char) => {
    const max = Math.max(MAX_MESSAGE_CHARS, MAX_ANSWER_CHARS);
    const text = char.repeat(Math.floor(max / char.length));
    expect(await readJson(post(JSON.stringify({ text, voice: true })))).toEqual({ text, voice: true });
  });
});
