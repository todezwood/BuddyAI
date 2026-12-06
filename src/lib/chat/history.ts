import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ChatItem, EventCard } from "./types";

const CARDS_TOOL = "show_event_cards";

// Tool calls whose result was an error. A rejected show_event_cards call showed nothing live,
// so it must not show cards on reload either.
function failedToolCalls(messages: BetaMessageParam[]) {
  const failed = new Set<string>();
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type === "tool_result" && block.is_error) failed.add(block.tool_use_id);
    }
  }
  return failed;
}

// Event ids Buddy showed as cards, so the page can load them before rendering the history.
export function shownEventIds(messages: BetaMessageParam[]): string[] {
  const ids = new Set<string>();
  const failed = failedToolCalls(messages);
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type !== "tool_use" || block.name !== CARDS_TOOL || failed.has(block.id)) continue;
      const input = block.input as { event_ids?: unknown };
      if (Array.isArray(input.event_ids)) {
        for (const id of input.event_ids) if (typeof id === "string") ids.add(id);
      }
    }
  }
  return [...ids];
}

// What the user sees of the stored conversation: their own messages, Buddy's text and the
// cards Buddy showed. Context system messages, tool results and thinking stay hidden.
export function visibleItems(messages: BetaMessageParam[], cards: Map<string, EventCard>): ChatItem[] {
  const items: ChatItem[] = [];
  const failed = failedToolCalls(messages);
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
      if (message.role === "assistant" && block.type === "tool_use" && block.name === CARDS_TOOL && !failed.has(block.id)) {
        const ids = (block.input as { event_ids?: unknown }).event_ids;
        const shown = Array.isArray(ids) ? [...new Set(ids)].flatMap((id) => cards.get(id) ?? []) : [];
        if (shown.length) items.push({ kind: "cards", cards: shown });
      }
    }
  }
  return items;
}
