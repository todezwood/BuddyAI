import { getCurrentUser } from "@/lib/auth";
import { agentDeps, listNotices, markNoticesSeen } from "@/lib/agents";
import { expireStale } from "@/lib/agents/coordinator";
import { drain } from "@/lib/agents/runner";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";

// Polled by the chat every few seconds while it's open. Each poll also moves the agent network
// forward a little, inside the request: on Replit Autoscale only requests get CPU, so open
// chats are what keep negotiations moving between cron ticks.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  try {
    const deps = agentDeps();
    // Unanswered proposals close here too, so open chats don't depend on the cron tick for it.
    await expireStale(db, deps);
    await drain(db, deps, { limit: 2, deadlineMs: 4000 });
  } catch (error) {
    logError("agents", "poll drain failed", error, { user: user.id });
  }
  const notices = await listNotices(db, user.id);
  await markNoticesSeen(db, user.id);
  return Response.json({ notices }, { headers: { "Cache-Control": "no-store" } });
}
