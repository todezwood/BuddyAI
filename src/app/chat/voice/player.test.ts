import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeechQueue } from "./player";

// The speech queue with a fake <audio> element and a fake /api/voice/speak, so ordering,
// stopping and blocked playback can be checked without a browser.

type Mode = "end" | "hold" | "block";

const blobs = new Map<string, Blob>();
let nextUrl = 0;
let mode: Mode = "end";
let played: string[] = [];
const fakes: FakeAudio[] = [];

class FakeAudio {
  src = "";
  preload = "";
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    fakes.push(this);
  }
  setAttribute() {}
  removeAttribute() {
    this.src = "";
  }
  load() {}
  pause() {}
  async play() {
    const blob = blobs.get(this.src);
    if (!blob || blob.type === "audio/wav") return; // the silent unlock clip
    if (mode === "block") throw new DOMException("needs a tap", "NotAllowedError");
    played.push(await blob.text());
    if (mode === "end") setTimeout(() => this.onended?.(), 0);
  }
}

// Each sentence's "MP3" is just its text. Responses can be held back to finish out of order.
const pending = new Map<string, () => void>();
let holdFetches = false;
let failText: string | null = null;
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  const { text } = JSON.parse(String(init?.body)) as { text: string };
  if (holdFetches && !text.startsWith("One sec")) {
    await new Promise<void>((resolve) => pending.set(text, resolve));
  }
  if (text === failText) return new Response("nope", { status: 502 });
  return new Response(new Blob([text], { type: "audio/mpeg" }));
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
async function settle(times = 10) {
  for (let i = 0; i < times; i++) await tick();
}

beforeEach(() => {
  blobs.clear();
  pending.clear();
  played = [];
  fakes.length = 0;
  mode = "end";
  holdFetches = false;
  failText = null;
  fetchMock.mockClear();
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:test/${nextUrl++}`;
    blobs.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function newQueue() {
  const queue = new SpeechQueue();
  const events = { idle: 0, blocked: 0, first: 0 };
  queue.onIdle = () => events.idle++;
  queue.onBlocked = () => events.blocked++;
  queue.onFirstAudio = () => events.first++;
  queue.unlock();
  return { queue, events };
}

describe("SpeechQueue", () => {
  it("plays sentences in order even when their audio arrives out of order", async () => {
    holdFetches = true;
    const { queue, events } = newQueue();
    queue.enqueue("First.");
    queue.enqueue("Second.");
    queue.enqueue("Third.");
    await tick();
    pending.get("Third.")?.();
    pending.get("Second.")?.();
    await tick();
    expect(played).toEqual([]); // still waiting on the first
    pending.get("First.")?.();
    await settle();
    expect(played).toEqual(["First.", "Second.", "Third."]);
    expect(events.first).toBe(1);
    expect(events.idle).toBe(1);
    expect(queue.active).toBe(false);
  });

  it("fetches at most two sentences ahead of the one playing", async () => {
    holdFetches = true;
    const { queue } = newQueue();
    for (const s of ["A.", "B.", "C.", "D.", "E."]) queue.enqueue(s);
    await tick();
    const asked = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).text);
    expect(asked.filter((t: string) => !t.startsWith("One sec"))).toEqual(["A.", "B.", "C."]);
    for (const resolve of pending.values()) resolve();
    await settle(20);
    for (const resolve of pending.values()) resolve();
    await settle(20);
    expect(played).toEqual(["A.", "B.", "C.", "D.", "E."]);
  });

  it("stops mid-sentence, then plays a new reply", async () => {
    mode = "hold";
    const { queue, events } = newQueue();
    queue.enqueue("Old reply, first sentence.");
    queue.enqueue("Old reply, second sentence.");
    await settle();
    expect(played).toEqual(["Old reply, first sentence."]);

    queue.stop();
    await settle();
    expect(queue.active).toBe(false);
    expect(events.idle).toBe(1);

    mode = "end";
    queue.newReply();
    queue.enqueue("New reply.");
    await settle();
    expect(played).toEqual(["Old reply, first sentence.", "New reply."]);
    expect(events.first).toBe(2);
  });

  it("restarts when new sentences arrive right after a stop, while the old loop is still waiting", async () => {
    holdFetches = true;
    const { queue } = newQueue();
    queue.enqueue("Never played.");
    await tick();
    queue.stop(); // the old loop is still awaiting this sentence's fetch
    holdFetches = false;
    queue.enqueue("Played after the stop.");
    pending.get("Never played.")?.();
    await settle();
    expect(played).toEqual(["Played after the stop."]);
  });

  it("skips a sentence whose audio failed", async () => {
    failText = "Broken.";
    const { queue } = newQueue();
    queue.enqueue("Before.");
    queue.enqueue("Broken.");
    queue.enqueue("After.");
    await settle();
    expect(played).toEqual(["Before.", "After."]);
  });

  it("reports blocked playback once and empties the queue", async () => {
    mode = "block";
    const { queue, events } = newQueue();
    queue.enqueue("One.");
    queue.enqueue("Two.");
    await settle();
    expect(events.blocked).toBe(1);
    expect(played).toEqual([]);
    expect(queue.active).toBe(false);
  });

  it("plays the filler, fetched once when first unlocked", async () => {
    const { queue } = newQueue();
    queue.unlock();
    queue.enqueueFiller();
    queue.enqueue("Found two shows.");
    await settle();
    expect(played).toEqual(["One sec, I'm looking that up.", "Found two shows."]);
    const fillerFetches = fetchMock.mock.calls.filter(([, init]) => String(init?.body).includes("One sec"));
    expect(fillerFetches).toHaveLength(1);
    expect(JSON.parse(String(fillerFetches[0][1]?.body)).seq).toBe(-1);
  });

  it("a stop doesn't wait for a filler that's still downloading", async () => {
    let releaseFiller: () => void = () => {};
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      if (text.startsWith("One sec")) await new Promise<void>((resolve) => (releaseFiller = resolve));
      return new Response(new Blob([text], { type: "audio/mpeg" }));
    });
    const { queue } = newQueue();
    queue.enqueueFiller();
    await tick();
    queue.stop();
    queue.newReply();
    queue.enqueue("The new reply.");
    await settle();
    expect(played).toEqual(["The new reply."]);
    releaseFiller();
  });

  it("uses a single audio element for everything", async () => {
    const { queue } = newQueue();
    queue.enqueue("One.");
    await settle();
    queue.unlock();
    queue.enqueue("Two.");
    await settle();
    expect(fakes).toHaveLength(1);
  });
});
