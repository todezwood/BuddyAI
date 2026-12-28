// Shared by the chat route, the engine and the client component, so no server-only imports.
import type { DraftOutcome, DraftPerson, DraftQuestion } from "@/lib/db/schema";
import type { PlaceSource } from "@/lib/places/sources";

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
  // Cancelled, postponed or taken down since it was found.
  unavailable?: boolean;
};

// A plan waiting for the user to confirm who's asked (see plan_drafts). state "expired" is a
// pending draft whose time ran out.
export type PickerView = {
  id: string;
  title: string;
  state: "pending" | "sent" | "cancelled" | "replaced" | "expired";
  people: DraftPerson[];
  questions: DraftQuestion[];
  unknown: string[];
  empty: "no_fit" | "unknown" | null;
  outcome: DraftOutcome | null;
  // The user's friends who can be asked (approved Friend Card), for adding someone by tap.
  invitable: { userId: string; name: string }[];
  maxInvites: number;
  // Another send can still be tried from the card.
  canRetry: boolean;
};

// What the chat shows: what the user said, Buddy's words, the events Buddy picked, plan cards
// waiting on the user to confirm who's asked, and the Google Maps sources under a reply that
// used them.
export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "buddy"; text: string }
  | { kind: "cards"; cards: EventCard[] }
  | { kind: "picker"; picker: PickerView }
  | { kind: "places"; places: PlaceSource[] };

// One line of the /api/chat response stream (newline-delimited JSON).
export type ChatFrame =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "cards"; cards: EventCard[] }
  | { type: "picker"; picker: PickerView }
  | { type: "places"; places: PlaceSource[] }
  | { type: "error"; text: string }
  | { type: "done" };

export const MAX_MESSAGE_CHARS = 2000;
