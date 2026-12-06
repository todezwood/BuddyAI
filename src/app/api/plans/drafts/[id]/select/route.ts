import { z } from "zod";
import { MAX_INVITES } from "@/lib/agents/coordinator";
import { updateDraftSelection } from "@/lib/agents/drafts";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";
import { logError } from "@/lib/log";

// The user changed who's on a plan card. Saved right away so a "yes" in chat sends what the card
// shows. friendIds may be empty (everyone removed); answered lists the "Which Sam?" questions the
// user settled. Nothing is sent from here.
const Body = z.object({
  friendIds: z.array(z.uuid()).max(MAX_INVITES),
  answered: z.array(z.string().max(200)).max(20),
});

export async function POST(request: Request, ctx: RouteContext<"/api/plans/drafts/[id]/select">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  const body = Body.safeParse(await readJson(request));
  if (!body.success || !z.uuid().safeParse(id).success) return new Response("Invalid request", { status: 400 });
  try {
    const draft = await updateDraftSelection(db, user.id, id, body.data, new Date());
    if (draft === "invalid") return new Response("Invalid request", { status: 400 });
    if (!draft) return new Response("Not found", { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    logError("agents", "draft select failed", error, { user: user.id, draft: id });
    return new Response("Couldn't save that change", { status: 500 });
  }
}
