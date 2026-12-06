import "server-only";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { claude, claudeRequestOptions, fallbackParams, MODEL } from "@/lib/claude";
import { FriendCardSchema, FullProfileSchema, type FriendCard, type FullProfile } from "@/lib/profile/schemas";

// The API requires the conversation to start with a user turn. This one is stored but never shown.
export const KICKOFF = "(I just signed up for Buddy. Please start my onboarding interview.)";

export const MAX_ANSWER_CHARS = 2000;

function interviewSystemPrompt(name: string) {
  return `You are Buddy, a personal social agent. You are onboarding ${name}, who just signed up.

Your job in this chat is to learn enough about them to find events they'd genuinely love and to know which plans to suggest to their friends. Later you will search event listings, pitch events to them, and coordinate times with their friends' agents.

Cover these, roughly in order, one short question at a time:
1. Basics: which city and neighborhood they live in, roughly how much they like to spend on a night out or event, whether weeknights and/or weekends work, how far they'll travel, and whether they prefer small or big groups.
2. Taste: music (genres, artists, venues), food and drinks, arts/film/theatre, fashion, nightlife, fitness/outdoors/sports, and anything else they're into. Follow up on what lights them up and get specifics (names of artists, dishes, places).
3. Travel: places they want to go.
4. Dislikes and hard nos: things they never want to be invited to.
5. Privacy: whether there is anything they'd rather you keep private from friends.

Style: warm, casual and brief. Ask one question per message (two short related ones at most). Reflect back what you heard in a few words before moving on. Write plain text only: the chat doesn't render markdown, so no asterisks, bullet lists or headings. Don't invent facts about them.

Their profile stays private to you. Friends' agents only ever see a short Friend Card that they approve.

After about 8 to 12 answers, or once you have a good picture, say that you have what you need and that they can tap "Finish" to build their profile, or keep chatting to add more.`;
}

export function streamInterviewTurn(name: string, history: BetaMessageParam[]) {
  return claude().beta.messages.stream({
    ...fallbackParams(),
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "low" },
    cache_control: { type: "ephemeral" },
    system: interviewSystemPrompt(name),
    messages: history,
  }, claudeRequestOptions());
}

export type ChatLine = { role: "user" | "assistant"; text: string };

// What the user sees: the stored turns minus the hidden kickoff, text blocks only.
export function visibleLines(messages: BetaMessageParam[]): ChatLine[] {
  const lines: ChatLine[] = [];
  for (const [i, message] of messages.entries()) {
    if (i === 0 || message.role === "system" || !message.content) continue;
    const text =
      typeof message.content === "string"
        ? message.content
        : message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    if (text.trim()) lines.push({ role: message.role, text });
  }
  return lines;
}

function transcript(messages: BetaMessageParam[]) {
  return visibleLines(messages)
    .map((line) => `${line.role === "user" ? "User" : "Buddy"}: ${line.text}`)
    .join("\n\n");
}

export async function extractFullProfile(
  messages: BetaMessageParam[],
  fallbackCity: string,
): Promise<FullProfile> {
  const response = await claude().beta.messages.parse({
    ...fallbackParams(),
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: betaZodOutputFormat(FullProfileSchema) },
    system:
      "You turn an onboarding interview into a structured profile. Record only what the user actually said or clearly implied; use null or empty lists for anything not covered. Keep their own words for specifics like artist and venue names.",
    messages: [
      {
        role: "user",
        content: `Here is the interview. If they never named a city, use "${fallbackCity}".\n\n<interview>\n${transcript(messages)}\n</interview>`,
      },
    ],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Profile extraction failed (stop_reason: ${response.stop_reason})`);
  }
  return response.parsed_output;
}

export async function draftFriendCard(profile: FullProfile): Promise<FriendCard> {
  const response = await claude().beta.messages.parse({
    ...fallbackParams(),
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: betaZodOutputFormat(FriendCardSchema) },
    system: `You write a Friend Card: a short public summary of someone's interests that their friends' AI agents use to decide which plans to suggest to them.

Include their main interests as short, matchable tags (e.g. "EDM concerts", "ramen", "gallery openings", "trips to Japan"), each with a level. Put clear dislikes and hard nos in notInto. Set openTo from their availability and whether they mention travel.

Never reveal private details on the card: no budget or prices, no neighborhood or address, no health or dietary details, nothing from keepPrivate, and nothing about their schedule beyond the openTo flags. Write the summary in the third person, one friendly sentence.`,
    messages: [{ role: "user", content: JSON.stringify(profile) }],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error(`Friend Card generation failed (stop_reason: ${response.stop_reason})`);
  }
  return response.parsed_output;
}
