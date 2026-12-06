import { describe, expect, it } from "vitest";
import { MAX_CHUNK, SentenceChunker, speakable, speakablePieces } from "./chunker";
import { ALLOWED_AUDIO, baseMime, pickRecorderMime } from "./mime";
import { isInAppBrowser } from "./webview";

// Feeds text in small pieces, the way the model streams it.
function stream(text: string, size = 3) {
  const chunker = new SentenceChunker();
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(...chunker.push(text.slice(i, i + size)));
  return [...out, ...chunker.flush()];
}

describe("SentenceChunker", () => {
  it("speaks the first sentence as soon as it's complete", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Oh, you'd love this one. Ther")).toEqual(["Oh, you'd love this one."]);
    expect(chunker.flush()).toEqual(["Ther"]);
  });

  it("waits for the next character before deciding a period ends a sentence", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Tickets are about $3.")).toEqual([]);
    expect(chunker.push("50 each, which is a steal for this lineup")).toEqual([]);
    expect(chunker.flush()).toEqual(["Tickets are about $3.50 each, which is a steal for this lineup"]);
  });

  it("doesn't split after abbreviations, initials or a.m./p.m.", () => {
    const text = "Dr. Dre and J. Cole play at 8 p.m. Friday on Valencia St. near the U.S. Mint, so it's perfect for you.";
    expect(stream(text)).toEqual([text]);
  });

  it("merges short sentences so speech isn't choppy", () => {
    const out = stream("Nice pick! Yes. That one's on Saturday night at a tiny club in the Mission. Want more?");
    expect(out).toEqual([
      "Nice pick! Yes.",
      "That one's on Saturday night at a tiny club in the Mission.",
      "Want more?",
    ]);
  });

  it("treats line breaks as boundaries", () => {
    expect(stream("Here's what I found for you\nTwo great shows this weekend near you in SF")).toEqual([
      "Here's what I found for you",
      "Two great shows this weekend near you in SF",
    ]);
  });

  it("caps long sentences at a pause", () => {
    const long = `${"word ".repeat(40)}and then, ${"more ".repeat(40)}end.`;
    const out = stream(long, 7);
    expect(out.length).toBeGreaterThan(1);
    for (const piece of out) expect(piece.length).toBeLessThanOrEqual(MAX_CHUNK);
    expect(out.join(" ").replace(/\s+/g, " ")).toBe(long.trim().replace(/\s+/g, " "));
  });

  it("caps a long sentence that completes inside a single delta", () => {
    const chunker = new SentenceChunker();
    const out = chunker.push(`${"word ".repeat(59)}hello. `);
    expect(out.length).toBeGreaterThan(1);
    for (const piece of out) expect(piece.length).toBeLessThanOrEqual(MAX_CHUNK);
  });

  it("returns nothing for empty input", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("")).toEqual([]);
    expect(chunker.flush()).toEqual([]);
  });

  it("keeps working after a flush (a tool call between two runs of text)", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("Let me look that up.")).toEqual([]);
    expect(chunker.flush()).toEqual(["Let me look that up."]);
    expect(chunker.push("Found two. ")).toEqual([]); // under the minimum once something was spoken
    expect(chunker.push("Both are this weekend and both are in your budget. ")).toEqual([
      "Found two. Both are this weekend and both are in your budget.",
    ]);
  });
});

describe("speakable", () => {
  it("replaces links and strips markdown", () => {
    expect(speakable("**Check** it out — https://lu.ma/abc123 & bring friends")).toBe(
      "Check it out, the link and bring friends",
    );
  });

  it("re-splits text that cleanup made longer than the limit", () => {
    const text = `${"go & ".repeat(49)}join us.`;
    expect(text.length).toBeLessThanOrEqual(MAX_CHUNK);
    const pieces = speakablePieces(text);
    expect(pieces.length).toBeGreaterThan(1);
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(MAX_CHUNK);
    expect(pieces.join(" ")).toBe(speakable(text));
    expect(speakablePieces("**")).toEqual([]);
  });

  it("drops chunks with nothing to say", () => {
    expect(speakable(" — ** ")).toBe("");
  });
});

describe("pickRecorderMime", () => {
  it("picks WebM/Opus where it's supported (Chrome, Safari 18.4+)", () => {
    const chrome = new Set(["audio/webm;codecs=opus", "audio/webm"]);
    expect(pickRecorderMime((t) => chrome.has(t))).toBe("audio/webm;codecs=opus");
  });

  it("falls back to MP4 on older Safari", () => {
    const safari17 = new Set(["audio/mp4", "audio/mp4;codecs=mp4a.40.2"]);
    expect(pickRecorderMime((t) => safari17.has(t))).toBe("audio/mp4;codecs=mp4a.40.2");
  });

  it("returns empty when nothing matches or the check throws", () => {
    expect(pickRecorderMime(() => false)).toBe("");
    expect(
      pickRecorderMime(() => {
        throw new Error("unsupported");
      }),
    ).toBe("");
  });

  it("reduces a type to its base for the server", () => {
    expect(baseMime("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(baseMime(" Audio/MP4 ")).toBe("audio/mp4");
    expect(ALLOWED_AUDIO.has(baseMime("audio/ogg;codecs=opus"))).toBe(true);
    expect(ALLOWED_AUDIO.has("video/mp4")).toBe(false);
  });
});

describe("isInAppBrowser", () => {
  it("spots app webviews but not real browsers", () => {
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) AppleWebKit Mobile/15E148 Instagram 300.0")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/450.0]")).toBe(true);
    expect(isInAppBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 18_4) Version/18.4 Mobile Safari/604.1")).toBe(false);
    expect(isInAppBrowser("Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36")).toBe(false);
  });
});
