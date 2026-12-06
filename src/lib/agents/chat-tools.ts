import "server-only";
import type { BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import type { PickerView } from "@/lib/chat/types";
import type { Db } from "@/lib/db";
import type { DraftPerson, DraftQuestion, DraftRequest } from "@/lib/db/schema";
import { log, logError } from "@/lib/log";
import { MAX_INVITES, type ExistingPlan, type NameMatch } from "./coordinator";
import { loadPickerView, pickerView, type ChatSend, type Prepared } from "./drafts";
import { checkMyEvenings, listMyPlans, prepareDraft, respondToPlan, sendPendingDraft, type StartPlanResult } from "./index";
import { howItStarted } from "./store";

// Buddy's plan tools for the Chat tab. A plan starts in two steps: make_plan_with_friends shows
// the user a card with exactly who would be asked, and nothing is sent until they confirm it (a
// tap on Send, or a yes that Buddy passes on with send_plan in a later round). Then the user's
// agent checks privately with each friend's own Buddy and only comes back (as a suggestion in
// this chat) once a time works for everyone.

type User = { id: string; name: string; city: string };
type Outcome = { content: string; isError?: boolean; picker?: PickerView };

// What a plan tool knows about the round it runs in.
//   toolUseId: this call's id, so its card can be put back in place when the chat reloads
//   historyLength: messages stored before this round (a draft made now can't be sent until later)
//   generation: the chat's generation, so Start over makes older drafts unsendable
//   userTexts: the user's own messages in this chat, newest first, for spotting friends they named
export type ToolContext = { toolUseId: string; historyLength: number; generation: number; userTexts: string[] };

const iso = z.iso.datetime({ offset: true });
const PlanInput = z.object({
  friends: z.array(z.string().trim().min(1).max(100)).max(MAX_INVITES),
  event_id: z.string().trim().min(1).max(200).optional(),
  activity: z.string().trim().min(1).max(120).optional(),
  after: iso.optional(),
  before: iso.optional(),
  start_hour: z.number().int().min(6).max(23).optional(),
  ask_again: z.boolean().optional(),
  even_if_busy: z.boolean().optional(),
});
const RespondInput = z.object({ plan_id: z.uuid(), proposal: z.number().int().min(1), decision: z.enum(["accept", "decline", "another_time"]) });
const CalendarInput = z.object({ after: iso, before: iso, start_hour: z.number().int().min(6).max(23).optional() });
const NoInput = z.object({});
const SendInput = z.object({});

export const PLAN_TOOLS: BetaTool[] = [
  {
    name: "make_plan_with_friends",
    description:
      "Get a plan with friends ready to send, or check whether a friend is free for something. This shows the user a card with exactly who would be asked; nothing is sent until they confirm, by tapping Send on the card or by saying yes (then call send_plan). Once sent, your agent asks each friend's own Buddy privately (their interests and calendars) and comes back in this chat only once a time works; friends hear nothing until then. Use event_id for a specific event from search results (fixed time), or activity for a flexible plan like dinner or drinks, with an optional after/before window (default: the next 7 days) and start_hour (default 19 = 7pm). friends is required: list every friend the user named or meant in this conversation, even if they named them several messages ago or by nickname or misspelling; use [] only when the user wants you to choose. To change who's on a card (\"add Sam\", \"not Priya\"), call this again with the full new list: it replaces the card. If there's already a plan for the event with those friends, the result says so and gives its plan_id. Call it as soon as the user asks to make plans with friends.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        friends: {
          type: "array",
          items: { type: "string" },
          description:
            "Who to ask (at most 6), named as get_friend_cards spells them (the full name is safest). Every friend the user named or referred to, even by nickname or misspelling, and even when a friend shares the user's own name. [] only when the user wants you to choose.",
        },
        event_id: { type: "string", description: "An event id from earlier search results" },
        activity: { type: "string", description: 'For a flexible plan, e.g. "dinner", "drinks", "a hike"' },
        after: { type: "string", description: "Earliest start, ISO 8601 with offset" },
        before: { type: "string", description: "Latest end, ISO 8601 with offset" },
        start_hour: { type: "integer", description: "Local hour flexible plans start at, 6–23" },
        ask_again: {
          type: "boolean",
          description: "Only when the user explicitly asks to invite these named friends anyway, after Buddy said they were already asked about this event. Needs friends.",
        },
        even_if_busy: {
          type: "boolean",
          description: "Only when the user explicitly says to go ahead even though their own calendar shows them busy or away then.",
        },
      },
      required: ["friends"],
      additionalProperties: false,
    },
  },
  {
    name: "send_plan",
    description:
      "Send the plan card you showed with make_plan_with_friends, exactly as it stands, to the friends on it. Only call this when the user clearly says yes to that card in a message after it was shown (\"yes\", \"send it\", \"go ahead\"). If they want changes, call make_plan_with_friends again instead. If they say no, don't call it, and don't suggest the same plan again unless they ask.",
    strict: true,
    input_schema: { type: "object", properties: {}, additionalProperties: false },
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
      return "Getting your plan ready…";
    case "send_plan":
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

function names(list: string[]) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

function matchedNote(matched: NameMatch[]) {
  if (!matched.length) return "";
  return ` Tell the user you took ${matched.map((m) => `"${m.asked}" to mean ${m.name}`).join(" and ")}.`;
}

// Plans for the same event that already include friends, with what Buddy can do about each.
function existingNote(plans: ExistingPlan[]) {
  return plans
    .map((p) => {
      const who = p.friendsGoing.length ? ` with ${names(p.friendsGoing)}` : "";
      const organizer = p.organizer === "the user" ? "the user organized it" : `${p.organizer} organized it`;
      const answer = p.waitingOnUser
        ? ` It's waiting on the user's answer: offer to lock them in, and if they say yes call respond_to_plan with plan_id ${p.planId} and proposal ${p.proposal}.`
        : "";
      return `Plan ${p.planId}, "${p.title}"${p.when ? `, ${p.when}` : ""}${who}: ${p.status}; ${organizer}.${answer}`;
    })
    .join(" ");
}

const NO_GUESS = "Don't guess at any other reason or say anything about how friends feel.";

export function describeStart(result: StartPlanResult): Outcome {
  switch (result.kind) {
    case "started": {
      const who = result.inviting ? `${result.inviting.join(", ")}'s Buddies` : "a few friends' Buddies whose cards fit";
      const skipped = result.skipped.length
        ? ` ${names(result.skipped)} ${result.skipped.length === 1 ? "was" : "were"} already asked about this event, so Buddy didn't ask again; if the user wants them asked anyway, call make_plan_with_friends with just them and ask_again: true. ${NO_GUESS}`
        : "";
      const elsewhere = result.alreadyPlanned.length ? ` There's also already a plan for this event: ${existingNote(result.alreadyPlanned)}` : "";
      const working = result.alsoWorking
        ? " Some friends weren't asked in this plan because your Buddy is already working on this event with them in the background; don't name anyone for that."
        : "";
      return {
        content: `Started plan ${result.planId}. Your agent is privately checking with ${who} about ${result.times} possible time${result.times === 1 ? "" : "s"}. Tell the user you're on it and will pop back here when something works. Don't promise it will work out, don't guess who was asked, and don't say who is or isn't free.${matchedNote(result.matched)}${skipped}${elsewhere}${working}`,
      };
    }
    case "already_planned": {
      // "friends going" says who's in; this never claims the named friends are going.
      const shown = result.plans.length ? `There's already a plan for this event, so Buddy won't start a duplicate. ${existingNote(result.plans)}` : "";
      const working = result.working
        ? ` ${shown ? "Your Buddy is also" : "Your Buddy is already"} working on this event with the user's friends in the background and will pop back here if a time works; don't name anyone for that one.`
        : "";
      const asked = result.askedBefore.length
        ? ` ${names(result.askedBefore)} ${result.askedBefore.length === 1 ? "was" : "were"} already asked about this event; if the user wants them asked anyway, call make_plan_with_friends with just them and ask_again: true.`
        : "";
      return { content: `${shown}${working}${asked}${matchedNote(result.matched)} Tell the user where it stands. ${NO_GUESS}`.trim() };
    }
    case "needs_friends":
      return { content: "The user has no friends on Buddy yet. They can add friends by email on the Friends page." };
    case "unknown_friends":
      return {
        content: `No friends on Buddy named anything like ${result.names.join(", ")}. The user's friends on Buddy are: ${result.known.join(", ")}. Ask the user which of them they mean; if it's someone else, suggest adding them on the Friends page.`,
      };
    case "ambiguous_friends":
      return {
        content: `More than one friend matches ${result.names.join(", ")}: ${result.options.join(", ")}. Ask the user which one they mean, then call make_plan_with_friends again with that full name.`,
      };
    case "nobody_fits": {
      const why: string[] = [];
      if (result.reasons.includes("asked_before")) {
        why.push(
          result.names.length
            ? `${names(result.names)} ${result.names.length === 1 ? "was" : "were"} already asked about this event, and Buddy never asks twice on its own. If the user explicitly wants them asked anyway, call make_plan_with_friends again with them and ask_again: true.`
            : "The friends who might fit were already asked about this event, and Buddy never asks twice on its own.",
        );
      }
      if (result.reasons.includes("cards_rule_out")) why.push("The other friends' cards say they're not into this kind of thing.");
      if (result.reasons.includes("agent_passed")) why.push("None of the user's friends' cards look like a good fit for this.");
      return { content: `Couldn't start this plan. ${why.join(" ")} Offer to ask specific friends or try something else. ${NO_GUESS}` };
    }
    case "event_not_found":
      return { content: "That event id isn't one Buddy knows. Search for it again first.", isError: true };
    case "event_passed":
      return { content: "That event starts too soon (or already happened) to plan around." };
    case "organizer_unavailable":
      return {
        content: `The user's own calendar shows them ${result.reason === "away" ? "away (a trip or out of office)" : "busy"} then, so nothing was sent. Tell them and ask whether to go ahead anyway; if they say yes, call make_plan_with_friends again with the same details and even_if_busy: true.`,
      };
    case "no_times":
      return {
        content:
          result.reason === "busy"
            ? "The user's calendar is busy at every time in that window, so nothing was sent. Offer a different window or time of day, or, if they say to go ahead anyway, call make_plan_with_friends again with even_if_busy: true."
            : "No time in that window fits the nights the user likes. Offer a different window or time of day.",
      };
    case "too_many_active":
      return { content: "The user already has 3 plans in progress. Suggest waiting for one to land first." };
    case "draft_gone":
      return { content: "That card was already sent, cancelled or replaced, so nothing new was sent. Check get_my_plans before saying where it stands." };
    case "ready":
      return { content: "Nothing was sent." };
  }
}

const FAILED =
  "Getting the plan ready failed because of a temporary problem on Buddy's side; nothing was sent to anyone. Tell the user it didn't go through and to try again in a minute. Don't guess at a reason: it isn't about their friends, names or calendars.";

// A send can fail after the plan already started, so this never claims nothing went out.
const SEND_FAILED =
  "Sending the plan hit a temporary problem on Buddy's side, and it may or may not have gone out. Call get_my_plans to check before saying anything about it or trying again. If the plan isn't there, tell the user it didn't go through and to tap Send on the card or try again in a minute. Don't guess at a reason.";

function notStarted(user: User, result: StartPlanResult, named: number, request: DraftRequest): Outcome {
  log("agents", "plan not started", {
    user: user.id,
    result: result.kind,
    // Whether Buddy named friends at all, and how many: the first thing to check when a
    // start goes wrong. Never the names themselves.
    named,
    reasons: result.kind === "nobody_fits" ? result.reasons.join(",") : result.kind === "no_times" ? result.reason : undefined,
    existing: result.kind === "already_planned" ? result.plans.length : undefined,
    askAgain: request.askAgain || undefined,
    evenIfBusy: request.evenIfBusy || undefined,
  });
  return describeStart(result);
}

function personNote(p: DraftPerson) {
  if (p.how === "close") return `${p.name} (they said "${p.asked}")`;
  if (p.how === "mentioned") return `${p.name} (named by the user earlier in this chat)`;
  if (p.how === "picked") return `${p.name} (your pick from their card)`;
  return p.name;
}

// What Buddy is told about the card it just showed.
export function describeDraft(prepared: Extract<Prepared, { kind: "draft" }>, named: number): string {
  const { draft, friends, mentioned, skipped, alreadyPlanned, alsoWorking } = prepared;
  const { people, questions, unknown, empty } = draft;
  const lines = [`Showed the user a card for "${draft.title}". Nothing has been sent yet.`];
  if (!named) {
    lines.push(
      mentioned
        ? "You named nobody, so the card uses the friends the user named in this chat."
        : empty
          ? "You named nobody, and none of their friends' cards look like an obvious fit, so the card lists all their friends to pick from."
          : "You named nobody, so the card has your picks from their friends' cards.",
    );
  }
  if (people.length) lines.push(`On the card: ${people.map(personNote).join("; ")}.`);
  if (questions.length) {
    lines.push(`Still to choose: ${questions.map((q) => `"${q.asked}" could be ${q.options.map((o) => o.name).join(" or ")}`).join("; ")}. Ask which one they mean (they can also tap it on the card).`);
  }
  if (unknown.length) {
    lines.push(
      `Not friends on Buddy: ${unknown.join(", ")}. Their friends on Buddy are: ${[...new Set(friends.map((f) => f.name))].join(", ")}. Ask who they meant; if it's someone else, suggest adding them on the Friends page.`,
    );
  }
  if (skipped.length) {
    lines.push(
      `${names(skipped)} ${skipped.length === 1 ? "was" : "were"} already asked about this event, so they're not on the card; if the user wants them asked anyway, call make_plan_with_friends again with them and ask_again: true. ${NO_GUESS}`,
    );
  }
  if (alreadyPlanned.length) lines.push(`Some friends they named aren't on the card because there's already a plan for this event: ${existingNote(alreadyPlanned)}`);
  if (alsoWorking) lines.push("Some friends they named aren't on the card because your Buddy is already working on this event with them in the background; don't name anyone for that.");
  lines.push(
    people.length && !questions.length
      ? "Tell the user who's on it by full name and ask them to confirm: they can tap Send on the card or just say yes, and then you call send_plan. Don't say it was sent."
      : "Ask the user who to invite: they can tap friends on the card, or tell you and you'll update it. Don't say anything was sent.",
  );
  return lines.join(" ");
}

async function preparePlan(db: Db, user: User, data: z.infer<typeof PlanInput>, ctx: ToolContext): Promise<Outcome> {
  const request: DraftRequest = {
    eventRef: data.event_id ?? null,
    activity: data.activity ?? null,
    after: data.after ?? null,
    before: data.before ?? null,
    startHour: data.start_hour ?? null,
    askAgain: Boolean(data.ask_again && data.friends.length),
    evenIfBusy: Boolean(data.even_if_busy),
  };
  const prepared = await prepareDraft({
    organizerId: user.id,
    named: data.friends,
    request,
    toolUseId: ctx.toolUseId,
    historyLength: ctx.historyLength,
    generation: ctx.generation,
    userTexts: ctx.userTexts,
  });
  if (prepared.kind === "not_started") return notStarted(user, prepared.result, data.friends.length, request);
  return { content: describeDraft(prepared, data.friends.length), picker: pickerView(prepared.draft, prepared.friends, new Date()) };
}

// What Buddy is told after send_plan.
export function describeSend(sent: ChatSend, draft?: { questions: DraftQuestion[] }): Outcome {
  switch (sent.kind) {
    case "none":
      return { content: "There's no plan card waiting to be sent, so nothing was sent. If the user wants a plan, call make_plan_with_friends first." };
    case "too_soon":
      return { content: "That card was only just shown, so nothing was sent. Wait for the user to answer it in their next message.", isError: true };
    case "refused":
      switch (sent.reason) {
        case "expired":
          return { content: "That card ran out of time, so nothing was sent. Offer to make it again." };
        case "unresolved": {
          const open = (sent.draft ?? draft)?.questions ?? [];
          return {
            content: `The card still has a name to settle (${open.map((q) => `"${q.asked}" could be ${q.options.map((o) => o.name).join(" or ")}`).join("; ")}), so nothing was sent. Ask which one they mean, then call make_plan_with_friends again with the full names.`,
          };
        }
        case "no_one":
          return {
            content:
              "Nobody is on the card, so nothing was sent. The user may have removed everyone on purpose: don't put anyone back or make the card again on your own. Tell them the card is empty and ask who they'd like to invite, or whether to drop the plan. Only call make_plan_with_friends again once they name someone or ask you to choose.",
          };
        case "too_many_tries":
          return { content: "That card has already been tried 3 times, so nothing was sent. Offer to make a fresh one." };
        default:
          return { content: "There's no plan card waiting to be sent, so nothing was sent." };
      }
    case "tried":
      return describeStart(sent.result);
  }
}

async function sendPlan(db: Db, user: User, ctx: ToolContext): Promise<Outcome> {
  const sent = await sendPendingDraft({ organizerId: user.id, historyLength: ctx.historyLength, generation: ctx.generation });
  if (sent.kind === "tried" && sent.result.kind !== "started") log("agents", "draft not sent", { user: user.id, draft: sent.draft.id, result: sent.result.kind });
  const outcome = describeSend(sent);
  return sent.kind === "tried" ? { ...outcome, picker: await loadPickerView(db, sent.draft, new Date()) } : outcome;
}

// Returns null for tools that aren't plan tools.
export async function runPlanTool(_db: Db, user: User, name: string, input: unknown, ctx: ToolContext): Promise<Outcome | null> {
  if (!PLAN_TOOL_NAMES.has(name)) return null;
  switch (name) {
    case "make_plan_with_friends": {
      const parsed = PlanInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      if (!parsed.data.event_id && !parsed.data.activity) return { content: "Give either event_id or activity.", isError: true };
      const badRange = rangeProblem(parsed.data.after, parsed.data.before);
      if (badRange) return badRange;
      try {
        return await preparePlan(_db, user, parsed.data, ctx);
      } catch (error) {
        logError("agents", "plan draft failed", error, { user: user.id, event: parsed.data.event_id, activity: parsed.data.activity });
        // The model never sees the error, so it must not invent a cause for it.
        return { content: FAILED, isError: true };
      }
    }
    case "send_plan": {
      const parsed = SendInput.safeParse(input);
      if (!parsed.success) return invalid(parsed.error);
      try {
        return await sendPlan(_db, user, ctx);
      } catch (error) {
        logError("agents", "plan send failed", error, { user: user.id });
        return { content: SEND_FAILED, isError: true };
      }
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
