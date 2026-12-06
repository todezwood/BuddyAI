import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChatItem, EventCard, PickerView } from "./types";

// show_listing_cards is the same tool under its SOURCES_V2 name (src/lib/sources/chat-tool.ts).
const CARDS_TOOLS = new Set(["show_event_cards", "show_listing_cards"]);
// The plan tool that shows a card of who would be asked (see src/lib/agents/drafts.ts).
const PLAN_TOOL = "make_plan_with_friends";

function resultText(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part?.type === "text" ? String(part.text) : "")).join("");
}

// For each show_event_cards call, the ids it actually showed, read from its own result
// ({ shown: [...] }, see tools.ts). Failed calls and ids it skipped never become cards.
function shownByCall(messages: BetaMessageParam[]) {
  const cardCalls = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_use" && CARDS_TOOLS.has(block.name)) cardCalls.add(block.id);
    }
  }
  const shown = new Map<string, string[]>();
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type !== "tool_result" || block.is_error || !cardCalls.has(block.tool_use_id)) continue;
      try {
        const ids = (JSON.parse(resultText(block.content)) as { shown?: unknown }).shown;
        if (Array.isArray(ids)) shown.set(block.tool_use_id, ids.filter((id): id is string => typeof id === "string"));
      } catch {
        // Not a result this version wrote; show nothing for it.
      }
    }
  }
  return shown;
}

// Event ids Buddy showed as cards, so the page can load them before rendering the history.
export function shownEventIds(messages: BetaMessageParam[]): string[] {
  return [...new Set([...shownByCall(messages).values()].flat())];
}

// The make_plan_with_friends calls in the conversation, so the page can load their plan cards.
export function planToolUseIds(messages: BetaMessageParam[]): string[] {
  const ids: string[] = [];
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) if (block.type === "tool_use" && block.name === PLAN_TOOL) ids.push(block.id);
  }
  return ids;
}

// What the user typed (or said) in this conversation, oldest first: never tool results or
// Buddy's own words.
export function userTexts(messages: BetaMessageParam[]): string[] {
  const texts: string[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    if (typeof message.content === "string") texts.push(message.content);
    else for (const block of message.content) if (block.type === "text") texts.push(block.text);
  }
  return texts.filter((t) => t.trim());
}

// What the user sees of the stored conversation: their own messages, Buddy's text, the event
// cards Buddy showed and its plan cards (pickers, keyed by the tool call that showed them).
// Context system messages, tool results and thinking stay hidden.
export function visibleItems(
  messages: BetaMessageParam[],
  cards: Map<string, EventCard>,
  pickers: Map<string, PickerView> = new Map(),
): ChatItem[] {
  const items: ChatItem[] = [];
  const shown = shownByCall(messages);
  const say = (kind: "user" | "buddy", text: string) => {
    if (!text.trim()) return;
    const last = items.at(-1);
    if (kind === "buddy" && last?.kind === "buddy") last.text += text;
    else items.push({ kind, text });
  };

  for (const message of messages) {
    if (message.role === "system") continue;
    if (typeof message.content === "string") {
      say(message.role === "user" ? "user" : "buddy", message.content);
      continue;
    }
    for (const block of message.content) {
      if (block.type === "text") say(message.role === "user" ? "user" : "buddy", block.text);
      if (message.role === "assistant" && block.type === "tool_use" && CARDS_TOOLS.has(block.name)) {
        const picked = (shown.get(block.id) ?? []).flatMap((id) => cards.get(id) ?? []);
        if (picked.length) items.push({ kind: "cards", cards: picked });
      }
      if (message.role === "assistant" && block.type === "tool_use" && block.name === PLAN_TOOL) {
        const picker = pickers.get(block.id);
        if (picker) items.push({ kind: "picker", picker });
      }
    }
  }
  return items;
}
