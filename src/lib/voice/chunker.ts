// Splits Buddy's streamed reply into sentences, so speech can start as soon as the first one is
// complete instead of after the whole reply. Shared by the browser and tests: no server imports.

const FIRST_MIN = 12;
const NEXT_MIN = 40;
export const MAX_CHUNK = 300;

// Words that end in a period without ending the sentence.
const ABBREVIATIONS = new Set(
  [
    "mr", "mrs", "ms", "dr", "st", "ave", "blvd", "rd", "vs", "etc", "approx", "no", "jr", "sr",
    "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
    "mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
  ],
);

// A sentence ends at . ! ? or … (plus any closing quotes or brackets) followed by whitespace, or
// at a line break. Requiring the whitespace means "3.5" or "U.S." never split while their
// characters are still streaming in: the decision waits for the next character.
const BOUNDARY = /([.!?…]+["'”’)\]]*)\s+|\n+/g;

function endsWithAbbreviation(text: string) {
  const word = /(\S+)\.$/.exec(text)?.[1]?.replace(/^[("'“‘[]+/, "");
  if (!word) return false;
  if (/^[A-Za-z]$/.test(word)) return true; // an initial, like "J. Cole"
  if (/^([A-Za-z]\.)+[A-Za-z]$/.test(word)) return true; // a.m, p.m, e.g, U.S
  return ABBREVIATIONS.has(word.toLowerCase());
}

// Splits text longer than MAX_CHUNK at the last comma-like pause, else the last space.
function splitLong(text: string): [string, string] {
  const head = text.slice(0, MAX_CHUNK);
  const pause = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "), head.lastIndexOf("— "));
  const cut = pause > MAX_CHUNK / 3 ? pause + 1 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : MAX_CHUNK;
  return [text.slice(0, cut).trim(), text.slice(cut).trimStart()];
}

// Cuts text into pieces of at most MAX_CHUNK characters (the speech route's limit).
function bounded(text: string): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX_CHUNK) {
    const [piece, after] = splitLong(rest);
    if (piece) out.push(piece);
    rest = after;
  }
  if (rest) out.push(rest);
  return out;
}

export class SentenceChunker {
  private buffer = "";
  private emitted = false;

  // Adds streamed text; returns any sentences that are now complete.
  push(delta: string): string[] {
    this.buffer += delta;
    return this.take();
  }

  // Ends the current run of text (a tool call or the end of the reply): returns what's left.
  flush(): string[] {
    const out = [...this.take(), ...bounded(this.buffer)];
    this.buffer = "";
    if (out.length) this.emitted = true;
    return out;
  }

  private take(): string[] {
    const out: string[] = [];
    let start = 0;
    BOUNDARY.lastIndex = 0;
    for (let match = BOUNDARY.exec(this.buffer); match; match = BOUNDARY.exec(this.buffer)) {
      const end = match.index + (match[1]?.length ?? 0);
      const sentence = this.buffer.slice(start, end).trim();
      if (match[1]?.endsWith(".") && endsWithAbbreviation(this.buffer.slice(start, end))) continue;
      if (sentence.length < (this.emitted || out.length ? NEXT_MIN : FIRST_MIN)) continue; // merge with the next
      out.push(...bounded(sentence));
      start = match.index + match[0].length;
    }
    this.buffer = this.buffer.slice(start);
    while (this.buffer.length > MAX_CHUNK) {
      const [piece, after] = splitLong(this.buffer);
      out.push(piece);
      this.buffer = after;
    }
    if (out.length) this.emitted = true;
    return out;
  }
}

// What to send to text-to-speech, in pieces within the speech limit: cleanup can make a piece
// longer ("&" becomes "and"), so it's cut again afterwards.
export function speakablePieces(text: string) {
  const spoken = speakable(text);
  return spoken ? bounded(spoken) : [];
}

// What to send to text-to-speech: links and markdown symbols read badly aloud. Returns "" when
// nothing speakable is left.
export function speakable(text: string) {
  const spoken = text
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/[*_#`~]/g, "")
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(spoken) ? spoken : "";
}
