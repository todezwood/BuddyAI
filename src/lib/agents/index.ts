import "server-only";
import { after } from "next/server";
import { db } from "@/lib/db";
import { logError } from "@/lib/log";
import { checkAvailability, type SlotVerdict } from "./calendar";
import { respondToPlan as respond, startPlan as start, type StartPlanInput } from "./coordinator";
import { productionDeps } from "./deps-server";
import { drain } from "./runner";
import { generateCandidates } from "./slots";
import { formatSlot } from "./store";

// The agent network's interface for the rest of the app (chat tools, routes, pages).
export { getPlanView, getThread, listMyPlans, listNotices, markNoticesSeen, noticesForContext } from "./store";
export type { NoticeView, PlanView } from "./store";
export type { StartPlanInput, StartPlanResult, RespondResult } from "./coordinator";

export function agentDeps() {
  return productionDeps(db);
}

// Best effort: run queued agent steps after this response. Polling and the cron tick are what
// guarantee progress; this just makes things snappier when the platform allows it.
export function kickAgents() {
  try {
    after(async () => {
      await drain(db, agentDeps(), { limit: 10, deadlineMs: 20_000 });
    });
  } catch (error) {
    // Never let the bonus path turn a plan that already started into a reported failure.
    logError("agents", "after() unavailable", error);
  }
}

export async function startPlan(input: StartPlanInput) {
  const result = await start(db, agentDeps(), input);
  if (result.kind === "started") kickAgents();
  return result;
}

export async function respondToPlan(userId: string, planId: string, decision: "accept" | "decline" | "another_time", proposal: number) {
  const result = await respond(db, agentDeps(), userId, planId, decision, proposal);
  kickAgents();
  return result;
}

// For the chat's check_my_calendar tool: the user's own evenings, judged by their own agent.
export async function checkMyEvenings(userId: string, from: Date, to: Date, startHour = 19) {
  const deps = agentDeps();
  const slots = generateCandidates({ windowStart: from, windowEnd: to, startHour, durationMinutes: 120, now: deps.now(), weeknights: true, weekends: true });
  const result = await checkAvailability(deps.calendar, userId, slots);
  return {
    connected: result.connected,
    days: result.slots.map((s) => ({ when: formatSlot(s), verdict: s.verdict as SlotVerdict })),
    notes: result.notes,
  };
}
