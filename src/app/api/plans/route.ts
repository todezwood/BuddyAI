import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { listMyPlans, startPlan } from "@/lib/agents";
import { MAX_INVITES } from "@/lib/agents/coordinator";
import { db } from "@/lib/db";
import { readJson } from "@/lib/http";
import { logError } from "@/lib/log";
import { getOnboardingStage } from "@/lib/profile/store";

const Body = z.object({
  friends: z.array(z.string().trim().min(1).max(100)).max(MAX_INVITES).optional(),
  eventId: z.string().trim().min(1).max(200).optional(),
  activity: z.string().trim().min(1).max(120).optional(),
  after: z.iso.datetime({ offset: true }).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  startHour: z.number().int().min(6).max(23).optional(),
  // Invite the named friends even if they said no to this event before.
  askAgain: z.boolean().optional(),
  // Go ahead even though the user's own calendar shows them busy or away then.
  evenIfBusy: z.boolean().optional(),
});

// The signed-in user's plans, as they're allowed to see them.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  return Response.json({ plans: await listMyPlans(db, user.id) });
}

// Start a plan: a specific event (eventId) or a flexible activity. The chat's plan tool calls
// the same startPlan.
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Not signed in", { status: 401 });
  if ((await getOnboardingStage(db, user.id)) !== "done") return new Response("Finish onboarding first", { status: 409 });
  const body = Body.safeParse(await readJson(request));
  if (!body.success || (!body.data.eventId && !body.data.activity)) {
    return new Response("Give an eventId or an activity", { status: 400 });
  }
  try {
    const result = await startPlan({
      organizerId: user.id,
      origin: "chat",
      eventRef: body.data.eventId,
      activity: body.data.activity,
      friendNames: body.data.friends,
      windowStart: body.data.after ? new Date(body.data.after) : null,
      windowEnd: body.data.before ? new Date(body.data.before) : null,
      startHour: body.data.startHour,
      askAgain: Boolean(body.data.askAgain && body.data.friends?.length),
      ignoreOrganizerCalendar: Boolean(body.data.evenIfBusy),
    });
    return Response.json(result);
  } catch (error) {
    logError("agents", "start plan failed", error, { user: user.id });
    return new Response("Couldn't start that plan", { status: 500 });
  }
}
