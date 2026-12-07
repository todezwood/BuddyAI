import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db";

// Each call to Claude plays the next script entry: a final message, or an error to throw.
type Step = { stop_reason: string; content: unknown[] } | Error;
const script: Step[] = [];
const toolRuns: string[] = [];

vi.mock("@/lib/claude", () => ({
  MODEL: "test-model",
  fallbackParams: () => ({ betas: [] }),
  claudeRequestOptions: () => ({}),
  claude: () => ({
    beta: {
      messages: {
        stream: () => {
          const step = script.shift()!;
          return {
            // Streams the reply's text the way the API does, so tests see frames in order.
            async *[Symbol.asyncIterator]() {
              if (step instanceof Error) throw step;
              for (const block of step.content as { type: string; text?: string }[]) {
                if (block.type === "text") yield { type: "content_block_delta", delta: { type: "text_delta", text: block.text } };
              }
            },
            finalMessage: async () => ({ ...step, model: "test-model", usage: { input_tokens: 1, output_tokens: 1 } }),
          };
        },
      },
    },
  }),
}));
vi.mock("./context", () => ({ buildTurnContext: async () => "context" }));
vi.mock("./tools", () => ({
  TOOLS: [],
  chatTools: () => [],
  toolStatus: () => null,
  runTool: async (_db: Db, _user: unknown, name: string) => {
    toolRuns.push(name);
    if (name === "find_places") {
      const sources = [
        { id: "a1", title: "Wildhawk - Google Maps", url: "https://maps.google.com/maps?cid=1" },
        { id: "b2", title: "Dalva - Google Maps", url: "https://maps.google.com/maps?cid=2" },
      ];
      return { content: JSON.stringify({ summary: "Wildhawk [0] 4.4★, 3464 19th St.", sources }), places: sources };
    }
    return { content: "Started plan p1." };
  },
}));

const { runChatRound } = await import("./engine");

const planCall = { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "make_plan_with_friends", input: {} }] };
function round() {
  return runChatRound({ db: {} as Db, user: { id: "u1", name: "Sam", city: "SF" }, history: [], text: "dinner with Ana", emit: () => {} });
}

beforeEach(() => {
  script.length = 0;
  toolRuns.length = 0;
});

describe("runChatRound", () => {
  it("keeps tool calls that already ran when a later step fails", async () => {
    script.push(planCall, new Error("Request timed out"));
    const result = await round();
    expect(toolRuns).toEqual(["make_plan_with_friends"]);
    expect(result.kind).toBe("partial");
    // The user's message, the context, the tool call and its result: a retry sees the plan.
    expect(result.kind === "partial" && result.turns.map((t) => t.role)).toEqual(["user", "system", "assistant", "user", "assistant"]);
    // Ends with Buddy's note, stored so it's still there after a reload.
    expect(result.kind === "partial" && result.turns.at(-1)!.content).toEqual([
      { type: "text", text: expect.stringContaining("still stands") },
    ]);
  });

  it("keeps them when a later step is cut off too", async () => {
    script.push(planCall, { stop_reason: "max_tokens", content: [] });
    expect((await round()).kind).toBe("partial");
  });

  it("shows the Google Maps sources the reply names right after it, and stores only those sources", async () => {
    script.push(
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "p1", name: "find_places", input: { query: "bar" } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Wildhawk is perfect for Friday." }] },
    );
    const frames: { type: string }[] = [];
    const result = await runChatRound({
      db: {} as Db,
      user: { id: "u1", name: "Sam", city: "SF" },
      history: [],
      text: "a bar for Friday",
      emit: (f) => frames.push(f),
    });
    // The reply first, then its sources.
    expect(frames.map((f) => f.type)).toEqual(["text", "places"]);
    expect(frames.at(-1)).toEqual({ type: "places", places: [{ id: "a1", title: "Wildhawk - Google Maps", url: "https://maps.google.com/maps?cid=1" }] });
    const stored = JSON.stringify(result.kind === "ok" && result.turns);
    expect(stored).toContain("Wildhawk - Google Maps");
    expect(stored).not.toContain("4.4");
    expect(stored).not.toContain("19th St");
  });

  it("shows the source when a follow-up names a place from an earlier round", async () => {
    const earlier = { id: "a1", title: "Wildhawk - Google Maps", url: "https://maps.google.com/maps?cid=1" };
    const history = [
      { role: "user" as const, content: "a bar for Friday" },
      { role: "assistant" as const, content: [{ type: "tool_use" as const, id: "p0", name: "find_places", input: { query: "bar" } }] },
      { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "p0", content: JSON.stringify({ sources: [earlier] }) }] },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "Wildhawk is great." }] },
    ];
    script.push({ stop_reason: "end_turn", content: [{ type: "text", text: "Wildhawk it is, see you there." }] });
    const frames: { type: string }[] = [];
    await runChatRound({ db: {} as Db, user: { id: "u1", name: "Sam", city: "SF" }, history, text: "let's do it", emit: (f) => frames.push(f) });
    expect(frames.at(-1)).toEqual({ type: "places", places: [earlier] });
  });

  it("still fails or discards a round where nothing ran", async () => {
    script.push(new Error("Request timed out"));
    await expect(round()).rejects.toThrow("timed out");
    script.push({ stop_reason: "max_tokens", content: [] });
    expect(await round()).toEqual({ kind: "discard", reason: "max_tokens" });
  });
});
