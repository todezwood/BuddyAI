// Plays Buddy's reply one sentence at a time, in order, while later sentences are still being
// generated. Browser only.
//
// iOS rules this is built around:
// - Audio may only start from a tap. unlock() plays a silent clip on the one <audio> element
//   inside the tap handler; later play() calls on that same element are then allowed, even after
//   an await. A second element would need its own tap, so there is only ever one.
// - No MediaSource (not on iPhone) and no Web Audio (muted by the silent switch): each sentence is
//   a small MP3 blob set as the element's src.

const AHEAD = 2; // sentences fetched beyond the one playing
const FILLER_TEXT = "One sec, I'm looking that up.";

type Entry = { text: string; seq: number; blob: Promise<Blob | null> | null; abort: AbortController };
type PlayResult = "ended" | "error" | "blocked" | "stopped";

// Resolves to null as soon as the signal aborts, so a stop() never waits on a slow download.
function unlessAborted(blob: Promise<Blob | null>, signal: AbortSignal): Promise<Blob | null> {
  if (signal.aborted) return Promise.resolve(null);
  return Promise.race([
    blob,
    new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null), { once: true })),
  ]);
}

// A 50 ms silent WAV, built here rather than shipped as a file.
function silentWav() {
  const rate = 8000;
  const samples = rate / 20;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit
  text(36, "data");
  view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128); // 8-bit silence is 128
  return new Blob([view.buffer], { type: "audio/wav" });
}

export class SpeechQueue {
  private audio: HTMLAudioElement | null = null;
  private entries: Entry[] = [];
  private draining = false;
  private generation = 0;
  private seq = 0;
  private finishCurrent: ((result: PlayResult) => void) | null = null;
  private filler: Promise<Blob | null> | null = null;
  private heardFirst = false;

  // Called when the last queued sentence has finished (or the queue was stopped).
  onIdle: () => void = () => {};
  // Called when the browser refused to play (no recent tap); the caller asks for a tap.
  onBlocked: () => void = () => {};
  // Called when text-to-speech isn't configured on the server.
  onUnavailable: () => void = () => {};
  // Called once per reply, when its first sentence starts playing.
  onFirstAudio: () => void = () => {};

  get active() {
    return this.draining || this.entries.length > 0;
  }

  // Must run synchronously inside a tap or click handler.
  unlock() {
    if (!this.audio) {
      this.audio = new Audio();
      this.audio.setAttribute("playsinline", "");
      this.audio.preload = "auto";
    }
    if (this.draining) return; // already playing, so already unlocked
    const url = URL.createObjectURL(silentWav());
    this.audio.src = url;
    this.audio
      .play()
      .catch(() => {})
      .finally(() => URL.revokeObjectURL(url));
    // Fetch the filler once, after the first tap, so it's ready before the first tool call.
    this.filler ??= this.fetchSpeech(FILLER_TEXT, -1, new AbortController().signal);
  }

  // Starts a new reply: sequence numbers (for the logs) and the first-audio callback reset.
  newReply() {
    this.seq = 0;
    this.heardFirst = false;
  }

  enqueue(text: string) {
    this.entries.push({ text, seq: this.seq++, blob: null, abort: new AbortController() });
    this.pump();
    void this.drain();
  }

  // "One sec, I'm looking that up." while a tool runs before anything was said.
  enqueueFiller() {
    if (!this.filler) return;
    this.entries.push({ text: FILLER_TEXT, seq: -1, blob: this.filler, abort: new AbortController() });
    void this.drain();
  }

  stop() {
    this.generation++;
    for (const entry of this.entries) entry.abort.abort();
    this.entries = [];
    this.finishCurrent?.("stopped");
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    }
  }

  // Starts fetching the next few sentences so each is ready when the previous one ends.
  private pump() {
    for (const entry of this.entries.slice(0, AHEAD + 1)) {
      entry.blob ??= this.fetchSpeech(entry.text, entry.seq, entry.abort.signal);
    }
  }

  private async fetchSpeech(text: string, seq: number, signal: AbortSignal): Promise<Blob | null> {
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, seq }),
        signal,
      });
      if (res.status === 503) this.onUnavailable();
      if (!res.ok) return null;
      return await res.blob();
    } catch {
      return null; // aborted or offline: skip this sentence, its text is on screen anyway
    }
  }

  private async drain() {
    if (this.draining) return;
    this.draining = true;
    const generation = this.generation;
    try {
      while (this.entries.length && generation === this.generation) {
        const entry = this.entries[0];
        this.pump();
        const blob = entry.blob ? await unlessAborted(entry.blob, entry.abort.signal) : null;
        if (generation !== this.generation) return;
        this.entries.shift();
        if (!blob || !this.audio) continue;
        if (!this.heardFirst && entry.seq >= 0) {
          this.heardFirst = true;
          this.onFirstAudio();
        }
        const result = await this.play(blob);
        if (result === "blocked") {
          this.stop();
          this.onBlocked();
          return;
        }
      }
    } finally {
      this.draining = false;
      // A stop() followed by new sentences while this loop was waiting: start a fresh loop.
      if (this.entries.length) void this.drain();
      else this.onIdle();
    }
  }

  private play(blob: Blob) {
    const audio = this.audio!;
    const url = URL.createObjectURL(blob);
    return new Promise<PlayResult>((resolve) => {
      let settled = false;
      const finish = (result: PlayResult) => {
        if (settled) return; // stop() already finished it; play() may still reject afterwards
        settled = true;
        audio.onended = null;
        audio.onerror = null;
        if (this.finishCurrent === finish) this.finishCurrent = null;
        URL.revokeObjectURL(url);
        resolve(result);
      };
      this.finishCurrent = finish;
      audio.onended = () => finish("ended");
      audio.onerror = () => finish("error");
      audio.src = url;
      audio.play().catch((error: unknown) => {
        finish(error instanceof DOMException && error.name === "NotAllowedError" ? "blocked" : "error");
      });
    });
  }
}
