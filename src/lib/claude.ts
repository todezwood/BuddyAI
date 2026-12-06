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

// For each streamed model call a person is waiting on. The SDK's own timeout (10 minutes by
// default) only covers waiting for the response to start; the signal also ends a stream that
// stalls partway, so a hung request fails with an error instead of holding the page open.
export function claudeRequestOptions() {
  return { timeout: 60_000, signal: AbortSignal.timeout(180_000) };
}
