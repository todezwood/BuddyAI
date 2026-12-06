import { z } from "zod";

// The privacy contract between agents. Everything an agent sends is parsed with one of these
// strict schemas before it is stored, so a bid can carry only booleans, enums and time slots:
// no free text from one person's agent ever reaches another person or their agent.

export const SlotSchema = z.strictObject({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) });
export const PrefSchema = z.enum(["great", "ok", "only_if_needed", "no"]);
export const DeclineReasonSchema = z.enum(["not_interested", "unavailable", "other"]);

// What a participant's agent learns about the plan. Third-party text (event titles, venues)
// arrives as JSON data, never as instructions.
export const PlanBriefSchema = z.strictObject({
  kind: z.enum(["event", "flexible"]),
  title: z.string(),
  activity: z.string().nullable(),
  durationMinutes: z.number(),
  event: z
    .strictObject({
      title: z.string(),
      source: z.string(),
      venue: z.string().nullable(),
      neighborhood: z.string().nullable(),
      priceCents: z.number().nullable(),
      tags: z.array(z.string()),
      url: z.string(),
    })
    .nullable(),
});
export type PlanBrief = z.infer<typeof PlanBriefSchema>;

export const CallForBidsPayload = z.strictObject({
  round: z.number().int(),
  plan: PlanBriefSchema,
  organizerName: z.string(),
  slots: z.array(SlotSchema),
});

export const BidPayload = z.strictObject({
  round: z.number().int(),
  interested: z.boolean(),
  declineReason: DeclineReasonSchema.nullable(),
  slots: z.array(SlotSchema.extend({ pref: PrefSchema })),
});
export type BidPayload = z.infer<typeof BidPayload>;

export const AwardPayload = z.strictObject({ round: z.number().int(), slot: SlotSchema, attendeeCount: z.number().int() });
export const EmptyPayload = z.strictObject({});

export const PAYLOADS = {
  call_for_bids: CallForBidsPayload,
  bid: BidPayload,
  award: AwardPayload,
  human_accepted: EmptyPayload,
  human_declined: EmptyPayload,
  human_another_time: EmptyPayload,
  // calendar: whether the event was written to the organizer's Google Calendar.
  confirmed: z.strictObject({ slot: SlotSchema, calendar: z.boolean() }),
  cancelled: EmptyPayload,
  expired: EmptyPayload,
} as const;
export type MessageKind = keyof typeof PAYLOADS;

// --- Model decisions (structured outputs: nullable instead of optional, no min/max) ---

export const FriendPickSchema = z.object({
  invite: z.array(z.object({ friendId: z.string().describe("The id of a friend from the list") })),
});
export type FriendPick = z.infer<typeof FriendPickSchema>;

export const ScreenSchema = z.object({
  interested: z.boolean().describe("Would they genuinely want to go, given their profile?"),
  declineReason: DeclineReasonSchema.nullable(),
  slots: z.array(
    z.object({
      slotId: z.string(),
      pref: PrefSchema.describe("great = ideal; ok = fine; only_if_needed = possible but not ideal; no = can't or won't"),
    }),
  ),
});
export type Screen = z.infer<typeof ScreenSchema>;

export const WhySchema = z.object({
  why: z.string().describe("One short, warm sentence to the friend on why they'd enjoy this, based only on their card"),
});

export const NoticeSchema = z.object({
  text: z.string().describe("One or two short sentences in plain text, no markdown"),
});

export const ScoutPickSchema = z.object({
  eventId: z.string().nullable().describe("The id of the single best event, or null if none is a strong fit"),
});
