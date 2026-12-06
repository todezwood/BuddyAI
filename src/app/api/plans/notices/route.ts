import { getCurrentUser } from "@/lib/auth";
import { listNotices, markNoticesSeen } from "@/lib/agents";
import { db } from "@/lib/db";

// Polled by the chat every few seconds while it's open: what this person's Buddy has surfaced.
// Only reads; the agent work runs in POST /api/plans/work, so it never delays this.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  const notices = await listNotices(db, user.id);
  await markNoticesSeen(db, user.id);
  return Response.json({ notices }, { headers: { "Cache-Control": "no-store" } });
}
