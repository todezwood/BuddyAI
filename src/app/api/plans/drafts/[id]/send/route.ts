import { z } from "zod";
import { sendDraft } from "@/lib/agents";
import { MAX_INVITES } from "@/lib/agents/coordinator";
import { getDraft, loadPickerView } from "@/lib/agents/drafts";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";
import { logError } from "@/lib/log";

// friendIds: exactly who the card shows when Send is tapped (the user may have added, removed or
// picked between two people with the same name). evenIfBusy and askAgain come from the card's
// one-tap retries after a send that didn't go.
const Body = z.object({
  friendIds: z.array(z.uuid()).min(1).max(MAX_INVITES),
  evenIfBusy: z.boolean().optional(),
  askAgain: z.boolean().optional(),
});

const REFUSED: Record<string, string> = {
  expired: "This card timed out. Ask Buddy again.",
  not_pending: "This card was already sent, cancelled or replaced.",
  too_many_tries: "This card has been tried a few times already. Ask Buddy for a fresh one.",
  unresolved: "Pick who you mean first.",
  no_one: "Pick at least one friend.",
  missing: "This card isn't yours.",
};

// The user tapped Send on a plan card: start the plan with exactly these friends. The only way
// (besides a "yes" Buddy passes on with send_plan) that a plan from chat reaches anyone.
export async function POST(request: Request, ctx: RouteContext<"/api/plans/drafts/[id]/send">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  const body = Body.safeParse(await readJson(request));
  if (!body.success || !z.uuid().safeParse(id).success) return new Response("Invalid request", { status: 400 });
  try {
    const sent = await sendDraft({ organizerId: user.id, draftId: id, friendIds: body.data.friendIds, evenIfBusy: body.data.evenIfBusy, askAgain: body.data.askAgain, via: "tap" });
    // A friend id that isn't one of this user's friends never starts anything.
    if (sent.kind === "tried" && sent.result.kind === "unknown_friends") return new Response("Invalid request", { status: 400 });
    const latest = sent.kind === "tried" ? sent.draft : await getDraft(db, user.id, id);
    if (!latest) return new Response("Not found", { status: 404 });
    return Response.json({
      picker: await loadPickerView(db, latest, new Date()),
      error: sent.kind === "refused" ? REFUSED[sent.reason] : null,
    });
  } catch (error) {
    logError("agents", "draft send failed", error, { user: user.id, draft: id });
    return new Response("Couldn't send that plan", { status: 500 });
  }
}
