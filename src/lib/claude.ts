import "server-only";
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = "claude-opus-5-5";

// If Claude Opus 5.5 declines a request, the API retries it on a fallback model it picks
// by refusal category, inside the same call.
export function fallbackParams(): { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: "default" } {
  return { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
}

let client: Anthropic | undefined;

// Created on first use so builds and tests don't need ANTHROPIC_API_KEY.
export function claude(): Anthropic {
  client ??= new Anthropic();
  return client;
}
