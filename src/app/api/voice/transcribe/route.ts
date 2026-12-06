import { log, logError } from "@/lib/log";
import { allow } from "@/lib/rate-limit";
import { DeepgramError, transcribe, VoiceNotConfigured } from "@/lib/voice/deepgram";
import { ALLOWED_AUDIO, baseMime } from "@/lib/voice/mime";
import { chatUserOrResponse, MAX_AUDIO_BYTES, MIN_AUDIO_BYTES, readLimited } from "@/lib/voice/request";

// One recorded voice message → its transcript. The body is the raw recording and Content-Type is
// the format MediaRecorder produced. The transcript is sent on to /api/chat by the browser, so
// the chat route stays the one place a round runs.
export async function POST(request: Request) {
  const auth = await chatUserOrResponse();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const mime = request.headers.get("content-type") ?? "";
  if (!ALLOWED_AUDIO.has(baseMime(mime))) return new Response("Unsupported audio format", { status: 415 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_AUDIO_BYTES) {
    return new Response("Recording too long", { status: 413 });
  }
  if (!allow(`stt:${user.id}`, 20, 60_000)) return new Response("Too many voice messages", { status: 429 });

  const audio = await readLimited(request.body, MAX_AUDIO_BYTES);
  if (!audio) return new Response("Recording too long", { status: 413 });
  if (audio.byteLength < MIN_AUDIO_BYTES) return new Response("Recording too short", { status: 400 });

  const started = Date.now();
  try {
    const transcript = await transcribe(audio, mime, { signal: request.signal });
    log("voice", "stt", {
      user: user.id,
      bytes: audio.byteLength,
      mime: baseMime(mime),
      ms: Date.now() - started,
      chars: transcript.length,
    });
    return Response.json({ transcript }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof VoiceNotConfigured) return new Response("Voice isn't set up", { status: 503 });
    logError("voice", "stt failed", error, {
      user: user.id,
      bytes: audio.byteLength,
      mime: baseMime(mime),
      status: error instanceof DeepgramError ? error.status : undefined,
    });
    return new Response("Couldn't transcribe that", { status: 502 });
  }
}
