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
            async *[Symbol.asyncIterator]() {
              if (step instanceof Error) throw step;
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

  it("still fails or discards a round where nothing ran", async () => {
    script.push(new Error("Request timed out"));
    await expect(round()).rejects.toThrow("timed out");
    script.push({ stop_reason: "max_tokens", content: [] });
    expect(await round()).toEqual({ kind: "discard", reason: "max_tokens" });
  });
});
