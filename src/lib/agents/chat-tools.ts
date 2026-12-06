import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { Db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { checkMyEvenings, listMyPlans, respondToPlan, startPlan, type StartPlanResult } from "./index";
import { howItStarted } from "./store";

// Buddy's plan tools for the Chat tab. Starting a plan hands it to the agent network: the
// user's agent checks privately with each friend's own Buddy and only comes back (as a
// suggestion in this chat) once a time works for everyone.

type User = { id: string; name: string; city: string };
type Outcome = { content: string; isError?: boolean };

const iso = z.iso.datetime({ offset: true });
const PlanInput = z.object({
  friends: z.array(z.string().trim().min(1).max(100)).max(8).optional(),
  event_id: z.string().trim().min(1).max(200).optional(),
  activity: z.string().trim().min(1).max(120).optional(),
  after: iso.optional(),
  before: iso.optional(),
  start_hour: z.number().int().min(6).max(23).optional(),
  ask_again: z.boolean().optional(),
});
const RespondInput = z.object({ plan_id: z.uuid(), proposal: z.number().int().min(1), decision: z.enum(["accept", "decline", "another_time"]) });
const CalendarInput = z.object({ after: iso, before: iso, start_hour: z.number().int().min(6).max(23).optional() });
const NoInput = z.object({});

export const PLAN_TOOLS: BetaTool[] = [
  {
    name: "make_plan_with_friends",
    description:
      "Start a plan with friends on Buddy. Your agent asks each friend's own Buddy privately (their interests and calendars) and comes back in this chat only once a time works; friends hear nothing until then. Use event_id for a specific event from search results (fixed time), or activity for a flexible plan like dinner or drinks, with an optional after/before window (default: the next 7 days) and start_hour (default 19 = 7pm). Leave friends empty to let your agent pick friends whose cards fit. Call it as soon as the user asks to make plans with friends. Buddy never invites the same friend to the same event twice on its own; set ask_again only when the user explicitly says to invite the named friends anyway.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        friends: { type: "array", items: { type: "string" }, description: "Friends' first names, as on their cards" },
        event_id: { type: "string", description: "An event id from earlier search results" },
        activity: { type: "string", description: 'For a flexible plan, e.g. "dinner", "drinks", "a hike"' },
        after: { type: "string", description: "Earliest start, ISO 8601 with offset" },
        before: { type: "string", description: "Latest end, ISO 8601 with offset" },
        start_hour: { type: "integer", description: "Local hour flexible plans start at, 6–23" },
        ask_again: {
          type: "boolean",
          description: "Only when the user explicitly asks to invite these named friends anyway, after Buddy couldn't include them. Needs friends.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_my_plans",
    description: "List the user's plans with friends and where each stands (working on it, proposed, confirmed, fell through), with plan ids for respond_to_plan.",
    strict: true,
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "respond_to_plan",
    description:
      "Record the user's answer to a plan that's waiting on them: accept, decline, or another_time (try different times; flexible plans only). proposal is the proposal number from get_my_plans or the plan update, so the answer applies to the time they actually saw. Only call this when the user clearly gives that answer about that plan.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        proposal: { type: "integer", description: "The proposal number the user is answering" },
        decision: { type: "string", enum: ["accept", "decline", "another_time"] },
      },
      required: ["plan_id", "proposal", "decision"],
      additionalProperties: false,
    },
  },
  {
    name: "check_my_calendar",
    description:
      "Check the user's own Google Calendar for which evenings (or another start_hour) are free, busy or away (trips, out of office) between after and before. Private to this chat.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        after: { type: "string", description: "ISO 8601 with offset" },
        before: { type: "string", description: "ISO 8601 with offset" },
        start_hour: { type: "integer" },
      },
      required: ["after", "before"],
      additionalProperties: false,
    },
  },
];

const PLAN_TOOL_NAMES = new Set(PLAN_TOOLS.map((t) => t.name));

export function planToolStatus(name: string): string {
  switch (name) {
    case "make_plan_with_friends":
      return "Checking in with your friends' Buddies…";
    case "check_my_calendar":
      return "Looking at your calendar…";
    case "get_my_plans":
      return "Checking on your plans…";
    default:
      return "";
  }
}

// Times are only scanned 60 days ahead (slots.ts), so a longer range would quietly come back
// partial. Ask for a shorter one instead.
const MAX_RANGE_DAYS = 60;
function rangeProblem(after?: string, before?: string): Outcome | null {
  if (!after || !before) return null;
  const days = (Date.parse(before) - Date.parse(after)) / 86_400_000;
  if (days <= 0) return { content: "before must be later than after.", isError: true };
  if (days > MAX_RANGE_DAYS) return { content: `That range is longer than ${MAX_RANGE_DAYS} days. Ask for a shorter one.`, isError: true };
  return null;
}

function invalid(error: z.ZodError): Outcome {
  return { content: `Invalid input: ${z.prettifyError(error)}`, isError: true };
}

// named: the user asked for specific friends, so a refusal must not read as "their cards say no".
export function describeStart(result: StartPlanResult, named = false): Outcome {
  switch (result.kind) {
    case "started": {
      const who = result.inviting ? `${result.inviting.join(", ")}'s Buddies` : "a few friends' Buddies whose cards fit";
      const skipped = result.skipped.length
        ? ` ${result.skipped.join(", ")} wasn't included this time. Don't guess why or say anything about how they feel; if the user wants them asked anyway, call make_plan_with_friends with just them and ask_again: true.`
        : "";
      return {
        content: `Started plan ${result.planId}. Your agent is privately checking with ${who} about ${result.times} possible time${result.times === 1 ? "" : "s"}. Tell the user you're on it and will pop back here when something works. Don't promise it will work out, don't guess who was asked, and don't say who is or isn't free.${skipped}`,
      };
    }
    case "needs_friends":
      return { content: "The user has no friends on Buddy yet. They can add friends by email on the Friends page." };
    case "unknown_friends":
      return {
        content: `No friends on Buddy named ${result.names.join(", ")}. The user's friends on Buddy are: ${result.known.join(", ")}. If one of those is clearly who they meant (a typo or nickname), call make_plan_with_friends again with that exact name; if unsure, ask them. If it's someone else, suggest adding them on the Friends page.`,
      };
    case "ambiguous_friends":
      return {
        content: `More than one friend matches ${result.names.join(", ")}: ${result.options.join(", ")}. Ask the user which one they mean, then call make_plan_with_friends again with that full name.`,
      };
    case "nobody_fits":
      return {
        content: named
          ? "Couldn't start this plan with those friends: Buddy doesn't invite the same friend to the same event twice on its own. Don't guess at a reason or say anything about them or how they feel. Offer something else, or, if the user explicitly wants them asked anyway, call make_plan_with_friends again with ask_again: true."
          : "None of the user's friends' cards suggest they'd be into this. Say so kindly, and offer to ask specific friends anyway or try something else.",
      };
    case "event_not_found":
      return { content: "That event id isn't one Buddy knows. Search for it again first.", isError: true };
    case "event_passed":
      return { content: "That event starts too soon (or already happened) to plan around." };
    case "organizer_unavailable":
      return { content: `The user's own calendar shows them ${result.reason === "away" ? "away (a trip or out of office)" : "busy"} then. Tell them and ask if they still want to try.` };
    case "no_times":
      return { content: "The user's calendar has no free times in that window (given which nights they like). Offer a different window or time of day." };
    case "already_planned":
      return { content: "There's already a plan in progress (or locked in) for this event with those friends, so Buddy won't start a duplicate. Check get_my_plans and tell the user where it stands." };
    case "too_many_active":
      return { content: "The user already has 3 plans in progress. Suggest waiting for one to land first." };
  }
}

// Returns null for tools that aren't plan tools.
export async function runPlanTool(_db: Db, user: User, name: string, input: unknown): Promise<Outcome | null> {
  if (!PLAN_TOOL_NAMES.has(name)) return null;
  switch (name) {
    case "make_plan_with_friends": {
      const parsed = PlanInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      const { friends, event_id, activity, after, before, start_hour, ask_again } = parsed.data;
      if (!event_id && !activity) return { content: "Give either event_id or activity.", isError: true };
      const badRange = rangeProblem(after, before);
      if (badRange) return badRange;
      let result: StartPlanResult;
      try {
        result = await startPlan({
          organizerId: user.id,
          origin: "chat",
          eventRef: event_id,
          activity: activity ?? null,
          friendNames: friends?.length ? friends : null,
          windowStart: after ? new Date(after) : null,
          windowEnd: before ? new Date(before) : null,
          startHour: start_hour ?? null,
          askAgain: Boolean(ask_again && friends?.length),
        });
      } catch (error) {
        logError("agents", "plan start failed", error, { user: user.id, event: event_id, activity });
        // The model never sees the error, so it must not invent a cause for it.
        return {
          content:
            "Starting the plan failed because of a temporary problem on Buddy's side; nothing was sent to anyone. Tell the user it didn't go through and to try again in a minute. Don't guess at a reason: it isn't about their friends, names or calendars.",
          isError: true,
        };
      }
      if (result.kind !== "started") log("agents", "plan not started", { user: user.id, result: result.kind, askAgain: ask_again || undefined });
      return describeStart(result, Boolean(friends?.length));
    }
    case "get_my_plans": {
      const parsed = NoInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      const plans = await listMyPlans(_db, user.id);
      if (!plans.length) return { content: "The user has no plans with friends yet." };
      return {
        content: JSON.stringify(
          plans.map((p) => ({
            plan_id: p.id,
            title: p.title,
            status: p.status,
            when: p.when,
            // Never the user, even when a friend shares their first name.
            friends_going: p.others,
            organizer: p.role === "organizer" ? "the user" : p.organizerName,
            you_are_organizer: p.role === "organizer",
            how_it_started: howItStarted(p),
            their_answer: p.myStatus,
            waiting_on_them: p.canRespond,
            proposal: p.proposal,
            another_time_possible: p.canReopen,
          })),
        ),
      };
    }
    case "respond_to_plan": {
      const parsed = RespondInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      const result = await respondToPlan(user.id, parsed.data.plan_id, parsed.data.decision, parsed.data.proposal);
      switch (result.kind) {
        case "accepted":
          return { content: result.confirmed ? "Recorded. The plan is confirmed; it'll be added to the calendar." : "Recorded. Waiting on the others; you'll tell them when it's locked in." };
        case "declined":
          return { content: "Recorded as a no. Nobody else is told why." };
        case "reopened":
          return { content: "Recorded. The agents are looking for another time; you'll come back here when one works." };
        case "not_pending":
          return { content: "That plan isn't waiting on the user right now (check get_my_plans)." };
        case "stale":
          return { content: "The time on that plan changed since the user saw it, so nothing was recorded. Check get_my_plans and confirm the new time with them." };
        case "expired":
          return { content: "That plan ran out of time before the user answered, so it's closed. Offer to try again." };
        case "cannot_reopen":
          return { content: "This plan can't look for another time (it's a fixed-time event, or already locked in), so nothing was recorded. Ask whether they're in or want to pass." };
      }
    }
    case "check_my_calendar": {
      const parsed = CalendarInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      const badRange = rangeProblem(parsed.data.after, parsed.data.before);
      if (badRange) return badRange;
      const result = await checkMyEvenings(user.id, new Date(parsed.data.after), new Date(parsed.data.before), parsed.data.start_hour);
      if (!result.connected) return { content: "Couldn't read the user's Google Calendar. They may need to sign in with Google again." };
      return { content: JSON.stringify(result) };
    }
  }
  return null;
}
