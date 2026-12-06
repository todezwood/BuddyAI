import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";
import { log, logError } from "@/lib/log";
import { KICKOFF, MAX_ANSWER_CHARS, streamInterviewTurn } from "@/lib/onboarding/interview";
import { appendTurns, getConversation, getOnboardingStage } from "@/lib/profile/store";
import { limitResponse, takeQuota } from "@/lib/usage";

const Body = z.object({ text: z.string().max(MAX_ANSWER_CHARS).nullable() });

// One interview turn. The client sends only its new answer (or null to start); history always
// comes from the database. Streams Buddy's reply as plain text, then stores both turns.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  if ((await getOnboardingStage(db, user.id)) !== "interview") {
    return new Response("Interview already finished", { status: 409 });
  }

  const body = Body.safeParse(await readJson(request));
  if (!body.success) return new Response("Invalid request", { status: 400 });

  const history = await getConversation(db, user.id);
  const text = body.data.text?.trim() ?? "";
  let userTurn: BetaMessageParam;
  if (history.length === 0) {
    userTurn = { role: "user", content: KICKOFF };
  } else if (text) {
    userTurn = { role: "user", content: text };
  } else {
    return new Response("Empty answer", { status: 400 });
  }

  // Only a turn that will reach Claude counts toward the limits.
  const limited = await takeQuota(db, user.id, "onboarding");
  if (limited) {
    log("onboarding", "usage limit", { user: user.id, limit: limited });
    return limitResponse(limited);
  }

  const stream = streamInterviewTurn(user.name, [...history, userTurn]);
  const encoder = new TextEncoder();

  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        const message = await stream.finalMessage();
        if (message.stop_reason === "refusal") {
          controller.enqueue(encoder.encode("\n\nSorry, I can't help with that one. Let's keep going."));
          return controller.close();
        }
        await appendTurns(db, user.id, [userTurn, { role: "assistant", content: message.content }]);
        controller.close();
      } catch (error) {
        logError("onboarding", "interview turn failed", error, { user: user.id });
        const retryable = error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError;
        controller.enqueue(
          encoder.encode(
            retryable
              ? "\n\nBuddy is busy right now. Please send that again in a moment."
              : "\n\nSomething went wrong on my end. Please send that again.",
          ),
        );
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(body$, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
