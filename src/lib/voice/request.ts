import "server-only";
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getOnboardingStage } from "@/lib/profile/store";

// 30 seconds of Opus or AAC is well under 1 MB; the cap only stops abuse.
export const MAX_AUDIO_BYTES = 2.5 * 1024 * 1024;
// Shorter than this is a tap, not speech (and not a valid file).
export const MIN_AUDIO_BYTES = 1024;

// The voice routes are open to the same people as /api/chat: signed in, onboarding done.
export async function chatUserOrResponse(): Promise<{ user: CurrentUser } | { response: Response }> {
  const user = await getCurrentUser();
  if (!user) return { response: new Response("Not signed in", { status: 401 }) };
  if ((await getOnboardingStage(db, user.id)) !== "done") {
    return { response: new Response("Finish onboarding first", { status: 409 }) };
  }
  return { user };
}

// Reads a request body up to `max` bytes. Route handlers have no built-in size limit, so a
// client that lies about (or omits) Content-Length is cut off here. Returns null when too big.
export async function readLimited(body: ReadableStream<Uint8Array> | null, max: number) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}
