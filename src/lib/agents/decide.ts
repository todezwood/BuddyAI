import type { FriendCard, FullProfile } from "@/lib/profile/schemas";
import type { FriendPick, PlanBrief, Screen } from "./schemas";
import type { SlotVerdict } from "./calendar";

// The judgment calls agents make with a model. Everything else (who is free, which slot wins,
// what state a plan is in) is plain code. Each input carries exactly what that agent may see:
//   pickFriends: the plan and friends' Friend Cards; no Full Profile at all, not even the
//                organizer's, so nothing private can end up in an invite
//   screen:      the invitee's own Full Profile and calendar notes, the plan as JSON, and the
//                organizer's public card; never the organizer's free-text note
//   writeNotice: the user's own context, for a line only they will see

export type FriendOption = { id: string; name: string; card: FriendCard };

export type ScreenInput = {
  userName: string;
  profile: FullProfile | null;
  plan: PlanBrief;
  organizerName: string;
  organizerCard: FriendCard | null;
  slots: { slotId: string; when: string; verdict: SlotVerdict }[];
  calendarNotes: string[];
};

export type NoticeInput = {
  userName: string;
  profile: FullProfile | null;
  kind: "suggestion" | "confirmed" | "expired" | "cancelled" | "reopened";
  plan: PlanBrief;
  when: string | null;
  // The other people going, by first name. Only people who are attending are ever named.
  others: string[];
  isOrganizer: boolean;
  organizerName: string;
  // suggestion: whether their calendar was checked. confirmed: whether it was added to it.
  calendarChecked: boolean;
};

export type ScoutEvent = { id: string; title: string; when: string; venue: string | null; price: string | null; tags: string[] };

export interface Decider {
  pickFriends(input: { plan: PlanBrief; organizerName: string; friends: FriendOption[]; namedIds: string[] | null }): Promise<FriendPick>;
  screen(input: ScreenInput): Promise<Screen>;
  writeNotice(input: NoticeInput): Promise<string>;
  pickScoutEvent(input: { profile: FullProfile | null; events: ScoutEvent[]; friendCards: FriendCard[] }): Promise<string | null>;
}

export function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

function list(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// Plain fallbacks, used when the model call fails, so a plan never stalls on wording.
export function templateNotice(input: NoticeInput): string {
  const what = input.plan.event?.title ?? input.plan.title;
  const who = input.others.length ? list(input.others) : "your friends";
  const cal = input.calendarChecked ? "" : " I couldn't check your calendar, so double-check that one.";
  switch (input.kind) {
    case "suggestion":
      return `Psst: ${input.isOrganizer ? "" : `${input.organizerName}'s Buddy and `}I lined something up. ${what}, ${input.when}, works for you and ${who}. Want in?${cal}`;
    case "reopened":
      return `Someone needed a different time for ${what}, so I'm checking a few more options. I'll come back when something works.`;
    case "confirmed":
      return `Locked in: ${what}, ${input.when}, with ${who}. ${input.calendarChecked ? "It's on your calendar." : "I couldn't add it to the calendar, so pop it in yourself."}`;
    case "cancelled":
      return `${what} fell through this time. I'll keep an eye out for something else.`;
    case "expired":
      return `I couldn't find a time for ${what} that works for everyone. Want me to try different days?`;
  }
}
