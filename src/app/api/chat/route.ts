import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { runChatRound } from "@/lib/chat/engine";
import { appendChatTurns, getChatState } from "@/lib/chat/store";
import { MAX_MESSAGE_CHARS, type ChatFrame } from "@/lib/chat/types";
import { db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { readJson } from "@/lib/http";
import { getOnboardingStage } from "@/lib/profile/store";
import { limitResponse, takeQuota } from "@/lib/usage";

// voice: the message was spoken (a transcript) and the reply will be read aloud.
const Body = z.object({ text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS), voice: z.boolean().optional() });

// One round of chatting with Buddy. The client sends only its new message; history always comes
// from the database. Streams newline-delimited JSON frames (see ChatFrame), then stores the
// whole round in one append, and only if the round completed.
//
// If the page goes away mid-reply (refresh, another tab), the round still finishes and is stored,
// so the question isn't lost: the reply shows up the next time the chat loads. Production's proxy
// doesn't reliably report a closed page anyway, so this keeps the behavior the same everywhere.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  if ((await getOnboardingStage(db, user.id)) !== "done") {
    return new Response("Finish onboarding first", { status: 409 });
  }
  const body = Body.safeParse(await readJson(request));
  if (!body.success) return new Response("Invalid request", { status: 400 });
  const limited = await takeQuota(db, user.id, "chat");
  if (limited) {
    log("chat", "usage limit", { user: user.id, limit: limited });
    return limitResponse(limited);
  }

  const { messages: history, generation } = await getChatState(db, user.id);
  const encoder = new TextEncoder();
  let closed = false;
  const started = Date.now();
  let firstText: number | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (frame: ChatFrame) => {
        if (frame.type === "text" && firstText === null) firstText = Date.now();
        if (!closed) controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
      };
      try {
        const result = await runChatRound({
          db,
          user: { id: user.id, name: user.name, city: user.city },
          history,
          text: body.data.text,
          emit,
          mode: body.data.voice ? "voice" : "chat",
        });
        log("chat", "round", {
          user: user.id,
          mode: body.data.voice ? "voice" : "chat",
          result: result.kind,
          ttft_ms: firstText === null ? undefined : firstText - started,
          total_ms: Date.now() - started,
        });
        if (result.kind === "ok" || result.kind === "partial") {
          const stored = await appendChatTurns(db, user.id, result.turns, generation);
          if (!stored) log("chat", "round not stored, conversation was erased", { user: user.id });
        }
        if (result.kind === "partial") {
          log("chat", "round cut short, kept its tool calls", { user: user.id, reason: result.reason });
          emit({
            type: "error",
            text:
              result.reason === "refusal"
                ? "Sorry, I can't help with the rest of that. Anything I already did above still stands."
                : "I got cut off there, but anything I already did above still stands. Ask me what's next.",
          });
        } else if (result.kind === "discard") {
          log("chat", "round discarded", { user: user.id, reason: result.reason });
          emit({
            type: "error",
            text:
              result.reason === "refusal"
                ? "Sorry, I can't help with that one. Ask me about something else?"
                : "I lost my train of thought there. Please send that again.",
          });
        }
        emit({ type: "done" });
      } catch (error) {
        logError("chat", "round failed", error, { user: user.id });
        const busy = error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError;
        emit({
          type: "error",
          text: busy
            ? "Buddy is busy right now. Please send that again in a moment."
            : "Something went wrong on my end. Please send that again.",
        });
      } finally {
        if (!closed) controller.close();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
