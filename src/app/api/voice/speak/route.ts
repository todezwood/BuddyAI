import { z } from "zod";
import { log, logError } from "@/lib/log";
import { allow } from "@/lib/rate-limit";
import { MAX_CHUNK } from "@/lib/voice/chunker";
import { DeepgramError, synthesize, VoiceNotConfigured } from "@/lib/voice/deepgram";
import { chatUserOrResponse } from "@/lib/voice/request";

const Body = z.object({ text: z.string().trim().min(1).max(MAX_CHUNK), seq: z.number().int().min(-1).max(1000) });

// One sentence of Buddy's reply → MP3. The browser asks for each sentence as the reply streams in
// and plays them in order; seq is only for the logs (seq=0 is the first sentence of a reply,
// seq=-1 the "looking that up" filler).
export async function POST(request: Request) {
  const auth = await chatUserOrResponse();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return new Response("Invalid request", { status: 400 });
  if (!allow(`tts:${user.id}`, 120, 60_000)) return new Response("Too many requests", { status: 429 });

  const started = Date.now();
  try {
    const res = await synthesize(body.data.text, { signal: request.signal });
    log("voice", "tts", { user: user.id, seq: body.data.seq, chars: body.data.text.length, ms: Date.now() - started });
    return new Response(res.body, {
      headers: { "Content-Type": res.headers.get("content-type") ?? "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof VoiceNotConfigured) return new Response("Voice isn't set up", { status: 503 });
    if (request.signal.aborted) return new Response(null, { status: 499 });
    logError("voice", "tts failed", error, {
      user: user.id,
      seq: body.data.seq,
      status: error instanceof DeepgramError ? error.status : undefined,
    });
    return new Response("Couldn't speak that", { status: 502 });
  }
}
