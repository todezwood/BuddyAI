import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { getPlanView, respondToPlan } from "@/lib/agents";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";

// proposal: the one the card showed, so an old card can never accept a newer time.
const Body = z.object({ decision: z.enum(["accept", "decline", "another_time"]), proposal: z.number().int().min(1) });

// The human's answer to a plan their Buddy surfaced: in, not this time, or another time.
export async function POST(request: Request, ctx: RouteContext<"/api/plans/[id]/respond">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  const body = Body.safeParse(await readJson(request));
  if (!body.success || !z.uuid().safeParse(id).success) return new Response("Invalid request", { status: 400 });
  const result = await respondToPlan(user.id, id, body.data.decision, body.data.proposal);
  return Response.json({ result, plan: await getPlanView(db, id, user.id) });
}
