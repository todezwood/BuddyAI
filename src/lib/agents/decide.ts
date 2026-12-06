import type { FriendCard, FullProfile } from "@/lib/profile/schemas";
import type { FriendPick, PlanBrief, Screen } from "./schemas";
import type { SlotVerdict } from "./calendar";

// The judgment calls agents make with a model. Everything else (who is free, which slot wins,
// what state a plan is in) is plain code. Each input carries exactly what that agent may see:
//   pickFriends: the plan and friends' Friend Cards; no Full Profile at all, not even the
//                organizer's. It only chooses, and only when the organizer named nobody: named
//                friends are invited in code. It writes nothing anyone sees.
//   writeWhy:    the plan and ONE friend's card, for the note only that friend sees, so no other
//                friend's card can leak into it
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
  // suggestion: whether their calendar was checked. confirmed: whether the event was written to
  // the organizer's calendar (for invitees that means an invite was sent, not that it's on theirs).
  calendarChecked: boolean;
};

export type ScoutEvent = { id: string; title: string; when: string; venue: string | null; price: string | null; tags: string[] };

export interface Decider {
  pickFriends(input: { plan: PlanBrief; organizerName: string; friends: FriendOption[] }): Promise<FriendPick>;
  writeWhy(input: { plan: PlanBrief; organizerName: string; friend: { name: string; card: FriendCard } }): Promise<string>;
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

// Added by code after the model's line (so the length cap can never cut it): the model is told
// not to mention calendars when calendarChecked is false.
export function calendarNote(input: NoticeInput): string {
  if (input.calendarChecked) return "";
  if (input.kind === "suggestion") return "I couldn't check your calendar, so double-check that one.";
  if (input.kind === "confirmed") return "I couldn't confirm it made it onto the calendar, so double-check it's there.";
  return "";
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
      return `Locked in: ${what}, ${input.when}, with ${who}. ${
        input.calendarChecked
          ? input.isOrganizer
            ? "It's on your calendar, and they've been invited."
            : `${input.organizerName}'s calendar invite is on its way.`
          : "I couldn't confirm it made it onto the calendar, so double-check it's there."
      }`;
    case "cancelled":
      return `${what} fell through this time. I'll keep an eye out for something else.`;
    case "expired":
      return `I couldn't find a time for ${what} that works for everyone. Want me to try different days?`;
  }
}
