import { describe, expect, it } from "vitest";
import { synthesize, transcribe } from "./deepgram";

// Against the real Deepgram API (a fraction of a cent), so it only runs when asked:
//   LIVE_VOICE=1 node --env-file=.env.local ./node_modules/vitest/vitest.mjs run src/lib/voice/live.test.ts
// Speaks a sentence with Aura-2, then transcribes that MP3 with Nova-3: proves the key, both
// model names, the default MP3 output and where the transcript sits in the response.
describe.skipIf(!process.env.LIVE_VOICE)("Deepgram, live", () => {
  it("round-trips a sentence through text-to-speech and speech-to-text", async () => {
    const speech = await synthesize("Anything fun this weekend in San Francisco?");
    expect(speech.headers.get("content-type")).toContain("audio/mpeg");
    const audio = new Uint8Array(await speech.arrayBuffer());
    expect(audio.byteLength).toBeGreaterThan(1024);

    const transcript = await transcribe(audio, "audio/mpeg");
    expect(transcript.toLowerCase()).toContain("weekend");
    expect(transcript.toLowerCase()).toContain("san francisco");
  }, 30_000);
});
