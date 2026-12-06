import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The voice routes with the signed-in user, onboarding and Deepgram faked. No network.
const auth = vi.hoisted(() => ({ user: null as null | { id: string; name: string; city: string } }));
const stage = vi.hoisted(() => ({ value: "done" }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => auth.user }));
vi.mock("@/lib/profile/store", () => ({ getOnboardingStage: async () => stage.value }));

const { POST: transcribe } = await import("@/app/api/voice/transcribe/route");
const { POST: speak } = await import("@/app/api/voice/speak/route");

const fetchMock = vi.fn<typeof fetch>();
let userCount = 0;

beforeEach(() => {
  // A fresh user per test keeps the per-user rate limit from leaking between tests.
  auth.user = { id: `user-${++userCount}`, name: "Sam", city: "San Francisco" };
  stage.value = "done";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DEEPGRAM_API_KEY", "test-key");
  vi.stubEnv("DEEPGRAM_STT_MODEL", "");
  vi.stubEnv("DEEPGRAM_TTS_VOICE", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function audioRequest(bytes: number, type = "audio/webm;codecs=opus", headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/voice/transcribe", {
    method: "POST",
    headers: { "Content-Type": type, ...headers },
    body: new Uint8Array(bytes),
  });
}

function deepgramTranscript(transcript: string) {
  return Response.json({ results: { channels: [{ alternatives: [{ transcript }] }] } });
}

describe("POST /api/voice/transcribe", () => {
  it("needs a signed-in user who finished onboarding", async () => {
    auth.user = null;
    expect((await transcribe(audioRequest(4000))).status).toBe(401);
    auth.user = { id: "u-onboarding", name: "Sam", city: "SF" };
    stage.value = "interview";
    expect((await transcribe(audioRequest(4000))).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects formats that aren't audio", async () => {
    expect((await transcribe(audioRequest(4000, "video/mp4"))).status).toBe(415);
    expect((await transcribe(audioRequest(4000, ""))).status).toBe(415);
  });

  it("rejects recordings that are too big, by header or by what actually arrives", async () => {
    const big = 3 * 1024 * 1024;
    expect((await transcribe(audioRequest(100, "audio/webm", { "Content-Length": String(big) }))).status).toBe(413);
    // No usable Content-Length: the streamed body is counted instead.
    const streamed = new Request("http://localhost/api/voice/transcribe", {
      method: "POST",
      headers: { "Content-Type": "audio/mp4" },
      body: new ReadableStream({
        start(controller) {
          for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(1024 * 1024));
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect((await transcribe(streamed)).status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a tap with no real recording", async () => {
    expect((await transcribe(audioRequest(10))).status).toBe(400);
  });

  it("says voice isn't set up when there's no key", async () => {
    vi.stubEnv("DEEPGRAM_API_KEY", "");
    expect((await transcribe(audioRequest(4000))).status).toBe(503);
  });

  it("reports a Deepgram failure as 502", async () => {
    fetchMock.mockResolvedValue(new Response("bad audio", { status: 400 }));
    expect((await transcribe(audioRequest(4000))).status).toBe(502);
  });

  it("returns the transcript, sending Deepgram the base format", async () => {
    fetchMock.mockResolvedValue(deepgramTranscript(" Anything fun this weekend? "));
    const res = await transcribe(audioRequest(4000, "audio/webm;codecs=opus"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ transcript: "Anything fun this weekend?" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("https://api.deepgram.com/v1/listen?");
    expect(String(url)).toContain("model=nova-3");
    const headers = new Headers(init?.headers);
    expect(headers.get("content-type")).toBe("audio/webm");
    expect(headers.get("authorization")).toBe("Token test-key");
  });

  it("accepts Safari's MP4 recordings", async () => {
    fetchMock.mockResolvedValue(deepgramTranscript("hi"));
    expect((await transcribe(audioRequest(4000, "audio/mp4"))).status).toBe(200);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("content-type")).toBe("audio/mp4");
  });

  it("rate-limits one user's voice messages", async () => {
    fetchMock.mockImplementation(async () => deepgramTranscript("hi"));
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await transcribe(audioRequest(4000))).status);
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe("POST /api/voice/speak", () => {
  function speakRequest(body: unknown) {
    return new Request("http://localhost/api/voice/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("validates the sentence", async () => {
    expect((await speak(speakRequest({ text: "", seq: 0 }))).status).toBe(400);
    expect((await speak(speakRequest({ text: "x".repeat(301), seq: 0 }))).status).toBe(400);
    expect((await speak(speakRequest({ text: "hi" }))).status).toBe(400);
  });

  it("streams Deepgram's MP3 back", async () => {
    fetchMock.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "audio/mpeg" } }));
    const res = await speak(speakRequest({ text: "Found two great shows.", seq: 0 }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("https://api.deepgram.com/v1/speak?model=aura-2-thalia-en");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "Found two great shows." });
  });

  it("refuses an oversized body without parsing it or calling Deepgram", async () => {
    const res = await speak(speakRequest({ text: "hi", seq: 0, padding: "x".repeat(10_000) }));
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports failures without leaking them", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));
    expect((await speak(speakRequest({ text: "hello there", seq: 1 }))).status).toBe(502);
    vi.stubEnv("DEEPGRAM_API_KEY", "");
    expect((await speak(speakRequest({ text: "hello there", seq: 1 }))).status).toBe(503);
  });
});
