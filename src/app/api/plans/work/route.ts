import { getCurrentUser } from "@/lib/auth";
import { agentDeps } from "@/lib/agents";
import { expireStale } from "@/lib/agents/coordinator";
import { drain } from "@/lib/agents/runner";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";
import { getOnboardingStage } from "@/lib/profile/store";

// Sent by an open chat alongside its notice poll, one at a time. It moves the agent network
// forward a little, inside the request: on Replit Autoscale only requests get CPU, so open chats
// are what keep negotiations moving between cron ticks. Kept apart from the notice poll so a
// slow step (a calendar read, a model call) never holds back notices already there.
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  // Same people as the chat that sends it.
  if ((await getOnboardingStage(db, user.id)) !== "done") return new Response("Finish onboarding first", { status: 409 });
  try {
    const deps = agentDeps();
    // Unanswered proposals close here too, so open chats don't depend on the cron tick for it.
    const expired = await expireStale(db, deps);
    const ran = await drain(db, deps, { limit: 2, deadlineMs: 4000 });
    return Response.json({ expired, ran }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logError("agents", "chat drain failed", error, { user: user.id });
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
