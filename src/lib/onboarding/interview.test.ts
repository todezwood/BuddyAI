import { describe, expect, it } from "vitest";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { KICKOFF, visibleLines } from "./interview";

describe("visibleLines", () => {
  it("hides the kickoff turn and thinking blocks, keeping what was said", () => {
    const messages: BetaMessageParam[] = [
      { role: "user", content: KICKOFF },
      { role: "assistant", content: [{ type: "text", text: "Hi! Where do you live?" }] },
      { role: "user", content: "The Mission" },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "sig" },
          { type: "text", text: "Nice. What music do you like?" },
        ],
      },
    ];
    expect(visibleLines(messages)).toEqual([
      { role: "assistant", text: "Hi! Where do you live?" },
      { role: "user", text: "The Mission" },
      { role: "assistant", text: "Nice. What music do you like?" },
    ]);
  });
});
