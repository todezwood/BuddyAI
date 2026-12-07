import { z } from "zod";

// Both schemas double as Claude structured-output formats, so they use `.nullable()` rather
// than `.optional()` and avoid min/max/regex constraints.

export const CATEGORIES = [
  "music",
  "food",
  "drinks",
  "nightlife",
  "arts",
  "film",
  "fashion",
  "fitness",
  "outdoors",
  "sports",
  "travel",
  "tech",
  "learning",
  "community",
  "other",
] as const;

export const Category = z.enum(CATEGORIES);
export const Level = z.enum(["high", "medium", "low"]);

// Private. Only the owner's own agent ever reads this.
export const FullProfileSchema = z.object({
  basics: z.object({
    city: z.string().describe('City and state, e.g. "San Francisco, CA"'),
    neighborhood: z.string().nullable(),
    budgetPerEventUsd: z.number().nullable().describe("Typical max spend per event, in US dollars"),
    maxTravelMinutes: z.number().nullable().describe("How far they will travel for an event"),
    preferredGroupSize: z.string().nullable(),
    weeknights: z.boolean().describe("Open to weeknight plans"),
    weekends: z.boolean().describe("Open to weekend plans"),
    availabilityNotes: z.string().nullable(),
  }),
  interests: z.array(
    z.object({
      category: Category,
      likes: z.array(z.string()).describe("Genres, styles or kinds of events"),
      specifics: z.array(z.string()).describe("Named artists, venues, dishes, designers, teams"),
      level: Level.describe("How much they care about this interest"),
    }),
  ),
  travelWishlist: z.array(z.string()),
  dietary: z.array(z.string()),
  dislikes: z.array(z.string()),
  hardNos: z.array(z.string()).describe("Things they never want to be invited to"),
  keepPrivate: z.array(z.string()).describe("Anything they asked not to share with friends"),
  notes: z.string().nullable(),
});
export type FullProfile = z.infer<typeof FullProfileSchema>;

// Shared with connected friends' agents. Deliberately has no fields for budget, location,
// schedule, diet or history: parsing with this schema strips anything else, so a tampered
// approval form or an over-eager model can't leak private details onto the card.
export const FriendCardSchema = z.object({
  summary: z.string().describe("One friendly sentence about what they're into"),
  interests: z.array(
    z.object({
      category: Category,
      tag: z.string().describe('Short tag a friend\'s agent can match, e.g. "EDM concerts"'),
      level: Level,
    }),
  ),
  notInto: z.array(z.string()),
  openTo: z.object({
    weeknights: z.boolean(),
    weekends: z.boolean(),
    outOfTownTrips: z.boolean(),
  }),
});
export type FriendCard = z.infer<typeof FriendCardSchema>;

// Limits on what a person may approve onto their card. The card is sent to Claude with every
// one of their friends' chats and plans, so its size is everyone's cost. Generous next to what
// the drafter writes; only checked on approval, so cards stored before these limits still parse.
export const FRIEND_CARD_LIMITS = { summary: 500, interests: 30, tag: 80, notInto: 30, notIntoItem: 120 } as const;

export const ApprovedFriendCardSchema = FriendCardSchema.extend({
  summary: z.string().max(FRIEND_CARD_LIMITS.summary),
  interests: z
    .array(
      z.object({
        category: Category,
        tag: z.string().max(FRIEND_CARD_LIMITS.tag),
        level: Level,
      }),
    )
    .max(FRIEND_CARD_LIMITS.interests),
  notInto: z.array(z.string().max(FRIEND_CARD_LIMITS.notIntoItem)).max(FRIEND_CARD_LIMITS.notInto),
});

// What to tell someone whose card breaks one of the limits above, or null when that isn't the
// problem. The editor caps the text boxes, but "Not into" is one comma-separated box.
export function cardLimitProblem(input: unknown): string | null {
  const result = ApprovedFriendCardSchema.safeParse(input);
  const issue = result.success ? undefined : result.error.issues.find((i) => i.code === "too_big");
  if (!issue) return null;
  const [field, index] = issue.path;
  if (field === "summary") return `The summary can be up to ${FRIEND_CARD_LIMITS.summary} characters.`;
  if (field === "interests") {
    return index === undefined
      ? `A card can have up to ${FRIEND_CARD_LIMITS.interests} interests.`
      : `Each interest can be up to ${FRIEND_CARD_LIMITS.tag} characters.`;
  }
  if (field === "notInto") {
    return index === undefined
      ? `"Not into" can list up to ${FRIEND_CARD_LIMITS.notInto} things.`
      : `Each thing in "Not into" can be up to ${FRIEND_CARD_LIMITS.notIntoItem} characters. Separate them with commas.`;
  }
  return null;
}
