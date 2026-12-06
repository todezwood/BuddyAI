import "server-only";
import { baseMime } from "./mime";

// Deepgram speech-to-text (Nova) and text-to-speech (Aura-2) over plain HTTPS. The key stays on
// the server: the browser only talks to /api/voice/*.

const API = "https://api.deepgram.com/v1";
const TIMEOUT_MS = 15_000;

export class VoiceNotConfigured extends Error {}

export class DeepgramError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function voiceConfigured() {
  return Boolean(process.env.DEEPGRAM_API_KEY);
}

function key() {
  const value = process.env.DEEPGRAM_API_KEY;
  if (!value) throw new VoiceNotConfigured("Missing DEEPGRAM_API_KEY");
  return value;
}

type Options = { signal?: AbortSignal; fetch?: typeof fetch };

function withTimeout(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// Only the status: an error body could echo what the user said, and it would end up in the logs.
async function failure(res: Response) {
  await res.body?.cancel().catch(() => {});
  return new DeepgramError(res.status, `Deepgram responded ${res.status}`);
}

// Recorded audio → text. Returns "" when nothing was said.
export async function transcribe(audio: Uint8Array, mime: string, opts: Options = {}) {
  const params = new URLSearchParams({
    model: process.env.DEEPGRAM_STT_MODEL || "nova-3",
    smart_format: "true",
    language: "en",
  });
  const res = await (opts.fetch ?? fetch)(`${API}/listen?${params}`, {
    method: "POST",
    // Codec parameters ("audio/webm;codecs=opus") aren't documented as accepted; Deepgram
    // detects the codec from the container anyway.
    headers: { Authorization: `Token ${key()}`, "Content-Type": baseMime(mime) },
    body: audio as BodyInit,
    signal: withTimeout(opts.signal),
  });
  if (!res.ok) throw await failure(res);
  const json = (await res.json()) as {
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
  };
  return (json.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "").trim();
}

// Text → MP3 (Deepgram's default encoding), streamed back as it's generated.
export async function synthesize(text: string, opts: Options = {}) {
  const params = new URLSearchParams({ model: process.env.DEEPGRAM_TTS_VOICE || "aura-2-thalia-en" });
  const res = await (opts.fetch ?? fetch)(`${API}/speak?${params}`, {
    method: "POST",
    headers: { Authorization: `Token ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: withTimeout(opts.signal),
  });
  if (!res.ok || !res.body) throw await failure(res);
  return res;
}
