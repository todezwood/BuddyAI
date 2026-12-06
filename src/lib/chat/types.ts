// Shared by the chat route, the engine and the client component, so no server-only imports.

export type EventCard = {
  id: string;
  source: string;
  title: string;
  url: string;
  startAt: string;
  timezone: string | null;
  venue: string | null;
  neighborhood: string | null;
  // null = unknown, 0 = free
  priceCents: number | null;
  soldOut: boolean;
  coverUrl: string | null;
};

// What the chat shows: what the user said, Buddy's words, and the events Buddy picked.
export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "buddy"; text: string }
  | { kind: "cards"; cards: EventCard[] };

// One line of the /api/chat response stream (newline-delimited JSON).
export type ChatFrame =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "cards"; cards: EventCard[] }
  | { type: "error"; text: string }
  | { type: "done" };

export const MAX_MESSAGE_CHARS = 2000;
