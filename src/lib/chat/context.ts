import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { Db } from "@/lib/db";
import { draftsForContext } from "@/lib/agents/drafts";
import { noticesForContext } from "@/lib/agents/store";
import { getFullProfile } from "@/lib/profile/store";

const TIME_ZONE = "America/Los_Angeles";
const PROFILE_OPEN = "<my_profile>";

export type ChatUser = { id: string; name: string; city: string };

// Where this message came from. Anything that changes per message belongs in the turn context,
// never in the system prompt, which must stay identical so earlier thinking stays valid.
export type ChatMode = "chat" | "voice";

// Each note is scoped to one reply: context messages stay in the stored history, so an unscoped
// "keep it short" from one voice message would keep later typed replies short too.
const MODE_NOTES: Record<ChatMode, string | null> = {
  chat: null,
  voice:
    "This message was spoken: it's a speech-to-text transcript and may contain recognition mistakes, so if it's garbled, briefly ask what they meant. Your reply will be read aloud: one to three short sentences, no lists, and never read out links, prices or addresses (any event cards you show appear on their screen). If you showed a plan card with make_plan_with_friends, say the full names of who's on it and ask for a yes: they may not be looking at the screen. This applies to this reply only.",
};

function systemText(message: BetaMessageParam) {
  if (message.role !== "system" || !message.content) return "";
  return typeof message.content === "string"
    ? message.content
    : message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

// The per-turn context, sent as a system message right after each user message. The top-level
// system prompt and tool list never change, so earlier thinking blocks stay valid; anything
// that changes (the date, the profile) arrives this way instead. The profile is repeated only
// when it differs from the last copy already in the conversation.
//
// Reads only this user's own Full Profile. Other people are reachable only through the
// get_friend_cards tool, which returns approved Friend Cards.
export async function buildTurnContext(
  db: Db,
  user: ChatUser,
  history: BetaMessageParam[],
  now: Date,
  mode: ChatMode = "chat",
) {
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(now);
  const lines = [`It is now ${when}. You are chatting with ${user.name}, who lives in ${user.city}.`];

  const profile = await getFullProfile(db, user.id);
  const block = profile ? `${PROFILE_OPEN}\n${JSON.stringify(profile)}\n</my_profile>` : null;
  const lastSent = history.map(systemText).findLast((text) => text.includes(PROFILE_OPEN));
  if (block && !lastSent?.includes(block)) {
    lines.push(
      `${user.name}'s private Full Profile, from their onboarding interview (latest version; it replaces any earlier copy):`,
      block,
    );
  }
  // Plan suggestions and updates the agent network showed in the chat since the last turn.
  const updates = await noticesForContext(db, user.id, history.length);
  if (updates) lines.push(updates);
  // Plan cards the user sent or cancelled by tapping, which Buddy can't otherwise see.
  const taps = await draftsForContext(db, user.id, history.length);
  if (taps) lines.push(taps);
  const note = MODE_NOTES[mode];
  if (note) lines.push(note);
  return lines.join("\n\n");
}
