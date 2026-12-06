import { z } from "zod";
import { cancelDraft, getDraft, loadPickerView } from "@/lib/agents/drafts";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";

// The user tapped Cancel on a plan card: nothing is sent, and Buddy hears about it on their next
// message so it doesn't bring the plan up again.
export async function POST(_request: Request, ctx: RouteContext<"/api/plans/drafts/[id]/cancel">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return new Response("Invalid request", { status: 400 });
  await cancelDraft(db, user.id, id, new Date());
  const draft = await getDraft(db, user.id, id);
  if (!draft) return new Response("Not found", { status: 404 });
  return Response.json({ picker: await loadPickerView(db, draft, new Date()) });
}
