import { getCurrentUser } from "@/lib/auth";
import { listMyPlans } from "@/lib/agents";
import { db } from "@/lib/db";

// The signed-in user's plans, as they're allowed to see them. Plans are started only from a
// plan card the user confirmed (see /api/plans/drafts and src/lib/agents/drafts.ts), never
// directly, so there's no POST here.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  return Response.json({ plans: await listMyPlans(db, user.id) });
}
