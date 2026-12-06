import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { getThread } from "@/lib/agents";
import { db } from "@/lib/db";

// "See how we worked this out": the Coordinator's view of the plan, filtered for this person.
// Anyone who can't see the plan gets a 404, not a 403, so plan ids reveal nothing.
export async function GET(_request: Request, ctx: RouteContext<"/api/plans/[id]/thread">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return new Response("Not found", { status: 404 });
  const thread = await getThread(db, id, user.id);
  if (!thread) return new Response("Not found", { status: 404 });
  return Response.json(thread);
}
