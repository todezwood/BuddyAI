import { sql } from "drizzle-orm";
import { boolean, date, index, jsonb, pgTable, primaryKey, text, timestamp, integer, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { TasteArtist } from "../music/taste";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  pictureUrl: text("picture_url"),
  city: text("city").notNull().default("San Francisco, CA"),
  googleRefreshToken: text("google_refresh_token"),
  grantedScopes: text("granted_scopes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Private. Only the owner's agent may read this.
export const fullProfiles = pgTable("full_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  profile: jsonb("profile").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// The onboarding interview, stored exactly as sent to Claude (including thinking blocks) and
// only ever appended to. The first entry is a hidden kickoff turn the user never sees.
export const onboardingConversations = pgTable("onboarding_conversations", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<BetaMessageParam[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// The ongoing chat with Buddy on the Chat tab, stored exactly as sent to Claude (thinking
// blocks, tool calls and results, and the per-turn context system messages) and only ever
// appended to, so earlier thinking blocks stay valid.
export const buddyConversations = pgTable("buddy_conversations", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<BetaMessageParam[]>().notNull().default([]),
  // Goes up on every Start over, so a round that began before it can tell and not store itself.
  generation: integer("generation").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Shared with connected friends' agents. Generated from the full profile, approved by the user.
export const friendCards = pgTable("friend_cards", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  card: jsonb("card").notNull(),
  version: integer("version").notNull().default(1),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
});

// Stored once per pair with userA < userB so a friendship has a single row.
// Friendships between two people on Buddy. The table keeps its original name, "connections", but
// code and copy call these friendships: a "connection" is a user's sign-in to a Source (Luma,
// Spotify; see luma_connections and spotify_connections).
export const connections = pgTable(
  "connections",
  {
    userA: uuid("user_a")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    userB: uuid("user_b")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "accepted"] }).notNull().default("pending"),
    // Who sent the request; only the other person can accept it.
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userA, t.userB] })],
);

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  // Plain text in the database (no CHECK); the list is TypeScript-only, so new Sources need no
  // migration. Keep in step with EventSource (events/types.ts).
  source: text("source", {
    enum: [
      "luma",
      "partiful",
      "manual",
      "resident_advisor",
      "ticketmaster",
      "seatgeek",
      "alamo_new_mission",
      "fort_mason",
      "sf_botanical_garden",
      "jcc_sf",
      "sffilm",
      "ucsf",
      "stanford",
      "jambase",
    ],
  }).notNull(),
  externalId: text("external_id").notNull().unique(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  endAt: timestamp("end_at", { withTimezone: true }),
  timezone: text("timezone"),
  venue: text("venue"),
  neighborhood: text("neighborhood"),
  priceCents: integer("price_cents"),
  coverUrl: text("cover_url"),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  // Billed artists, for matching shows to the user's Spotify artists (RA, Ticketmaster).
  lineup: jsonb("lineup").$type<string[]>().notNull().default([]),
  soldOut: boolean("sold_out").notNull().default(false),
});

export const invitations = pgTable("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id")
    .notNull()
    .references(() => events.id, { onDelete: "cascade" }),
  fromUser: uuid("from_user")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  toUser: uuid("to_user")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  status: text("status", {
    enum: ["pending", "screened_out", "asked", "accepted", "declined", "scheduled"],
  })
    .notNull()
    .default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type NegotiationMessage = {
  from: string;
  kind: "propose" | "counter" | "accept" | "reject";
  windows: { start: string; end: string }[];
  note?: string;
  at: string;
};

export const negotiations = pgTable("negotiations", {
  id: uuid("id").primaryKey().defaultRandom(),
  invitationId: uuid("invitation_id")
    .notNull()
    .unique()
    .references(() => invitations.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<NegotiationMessage[]>().notNull().default([]),
  finalStart: timestamp("final_start", { withTimezone: true }),
  finalEnd: timestamp("final_end", { withTimezone: true }),
  calendarEventId: text("calendar_event_id"),
});

// --- Music: Spotify connection, listening taste, and show sources ---

// Private to the owner's agent, like the Full Profile.
export const spotifyConnections = pgTable("spotify_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  spotifyUserId: text("spotify_user_id").notNull(),
  refreshToken: text("refresh_token").notNull(),
  scopes: text("scopes"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});

// Snapshot of the user's top and followed Spotify artists, refreshed at most daily.
export const musicTaste = pgTable("music_taste", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  artists: jsonb("artists").$type<TasteArtist[]>().notNull().default([]),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per pull from an outside event source, so each city is fetched at most once a
// day and blocks (e.g. RA refusing us) are recorded instead of retried.
export const sourceFetches = pgTable("source_fetches", {
  id: uuid("id").primaryKey().defaultRandom(),
  source: text("source", {
    enum: [
      "resident_advisor",
      "ticketmaster",
      "seatgeek",
      "alamo_new_mission",
      "fort_mason",
      "sf_botanical_garden",
      "jcc_sf",
      "sffilm",
      "ucsf",
      "stanford",
      "jambase",
    ],
  }).notNull(),
  city: text("city").notNull(),
  status: text("status", { enum: ["ok", "blocked", "error"] }).notNull(),
  eventCount: integer("event_count").notNull().default(0),
  detail: text("detail"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});

// A user's Luma sign-in, used only to call the Luma MCP server's event search for them.
// Luma may rotate the refresh token on each refresh, so the latest one is always saved.
export const lumaConnections = pgTable("luma_connections", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  scope: text("scope"),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});

// --- Agent network: plans worked out between people's Buddies ---
//
// A plan is negotiated by a Coordinator (plain code) with each participant's own agent, using
// a contract-net round: call for bids on candidate slots, collect each agent's bid, award the
// best slot. Agents never see each other's bids. Shapes follow A2A v1: a plan is an A2A
// context, each participant's part of it is an A2A task, and agent_messages are A2A messages.

export type PlanSlot = { start: string; end: string };

// A plan draft's details (see planDrafts).
export type DraftRequest = {
  eventRef: string | null;
  activity: string | null;
  after: string | null;
  before: string | null;
  startHour: number | null;
  askAgain: boolean;
  evenIfBusy: boolean;
};
// how: exact (the name Buddy passed), close (a typo or short form of it: asked is what was
// passed), mentioned (Buddy named nobody but the user did), picked (Buddy chose from cards).
export type DraftPerson = { userId: string; name: string; how: "exact" | "close" | "mentioned" | "picked"; asked?: string };
export type DraftQuestion = { asked: string; options: { userId: string; name: string }[] };
// What the user sees after a send. fix: a one-tap retry the card can offer.
export type DraftOutcome = { text: string; ok: boolean; fix?: "even_if_busy" | "ask_again" };
export type SlotPref = "great" | "ok" | "only_if_needed" | "no";
export type MessagePart = { data: unknown; mediaType: "application/json" };

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizerId: uuid("organizer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    origin: text("origin", { enum: ["chat", "scout"] }).notNull(),
    kind: text("kind", { enum: ["event", "flexible"] }).notNull(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    activity: text("activity"),
    windowStart: timestamp("window_start", { withTimezone: true }),
    windowEnd: timestamp("window_end", { withTimezone: true }),
    // Local hour the organizer wants flexible slots to start at (19 = 7pm).
    startHour: integer("start_hour"),
    durationMinutes: integer("duration_minutes").notNull().default(120),
    // The organizer said to go ahead even though their own calendar showed them busy or away:
    // every round keeps those times instead of dropping them.
    organizerCalendarIgnored: boolean("organizer_calendar_ignored").notNull().default(false),
    status: text("status", {
      enum: ["screening", "negotiating", "proposed", "confirmed", "cancelled", "expired"],
    })
      .notNull()
      .default("screening"),
    round: integer("round").notNull().default(1),
    // Counts awards; a plan can be re-awarded in the same round after "another time".
    proposal: integer("proposal").notNull().default(0),
    // The organizer plus at least one friend.
    minAccepts: integer("min_accepts").notNull().default(2),
    // This round's candidate slots, and every slot already tried in an earlier round.
    candidates: jsonb("candidates").$type<PlanSlot[]>().notNull().default([]),
    tried: jsonb("tried").$type<PlanSlot[]>().notNull().default([]),
    roundDeadline: timestamp("round_deadline", { withTimezone: true }),
    finalStart: timestamp("final_start", { withTimezone: true }),
    finalEnd: timestamp("final_end", { withTimezone: true }),
    calendarEventId: text("calendar_event_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("plans_organizer_idx").on(t.organizerId), index("plans_status_idx").on(t.status)],
);

export const planParticipants = pgTable(
  "plan_participants",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The A2A task id for this participant's part of the plan.
    taskId: uuid("task_id").notNull().defaultRandom().unique(),
    role: text("role", { enum: ["organizer", "invitee"] }).notNull(),
    // A2A task state. input_required = waiting on the human; rejected = the agent or human said no.
    taskState: text("task_state", {
      enum: ["submitted", "working", "input_required", "completed", "rejected", "failed", "canceled"],
    })
      .notNull()
      .default("submitted"),
    // Private to the Coordinator: never shown to another participant.
    interested: boolean("interested"),
    declineReason: text("decline_reason", { enum: ["not_interested", "unavailable", "other"] }),
    bid: jsonb("bid").$type<(PlanSlot & { pref: SlotPref })[]>(),
    bidRound: integer("bid_round"),
    // Whether this person's own calendar could actually be read for their latest answer.
    calendarChecked: boolean("calendar_checked"),
    // In the awarded slot's group. Only these people are ever named to each other.
    attending: boolean("attending").notNull().default(false),
    humanStatus: text("human_status", { enum: ["pending", "accepted", "declined"] }),
    // The organizer's note for this friend, written from their Friend Card. Shown to this
    // participant's human in their suggestion, never to their screening agent.
    why: text("why"),
  },
  (t) => [primaryKey({ columns: [t.planId, t.userId] }), index("plan_participants_user_idx").on(t.userId)],
);

export const agentMessages = pgTable(
  "agent_messages",
  {
    messageId: uuid("message_id").primaryKey().defaultRandom(),
    contextId: uuid("context_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    taskId: uuid("task_id"),
    role: text("role", { enum: ["agent", "coordinator", "user"] }).notNull(),
    fromUser: uuid("from_user").references(() => users.id, { onDelete: "cascade" }),
    toUser: uuid("to_user").references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "call_for_bids",
        "bid",
        "award",
        "human_accepted",
        "human_declined",
        "human_another_time",
        "confirmed",
        "cancelled",
        "expired",
      ],
    }).notNull(),
    round: integer("round").notNull().default(1),
    parts: jsonb("parts").$type<MessagePart[]>().notNull().default([]),
    dedupeKey: text("dedupe_key").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("agent_messages_context_idx").on(t.contextId)],
);

// One row per agent step. Claimed with FOR UPDATE SKIP LOCKED, so any instance can run any
// task; a crashed run is picked up again once locked_until passes.
export const agentTasks = pgTable(
  "agent_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["bid", "tally", "surface", "finalize", "scout"] }).notNull(),
    // Whose agent runs it; null for the Coordinator.
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    planId: uuid("plan_id").references(() => plans.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status", { enum: ["queued", "running", "done", "failed"] }).notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastError: text("last_error"),
    // Set on each claim; completing or failing a task requires the current claim's token, so
    // a worker whose lease expired can't overwrite the run that took over.
    claimToken: uuid("claim_token"),
    // Unique only among queued tasks: repeat wakeups merge while one is waiting, but a new
    // one can queue once the earlier one has started. Scout keys are unique in every state.
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("agent_tasks_dedupe_queued").on(t.dedupeKey).where(sql`status = 'queued'`),
    uniqueIndex("agent_tasks_dedupe_scout").on(t.dedupeKey).where(sql`kind = 'scout'`),
    index("agent_tasks_ready_idx").on(t.status, t.runAfter),
  ],
);

// What a user's own Buddy surfaces in their chat about a plan. Kept apart from the
// append-only buddy_conversations so it never races with a chat round.
export const chatNotices = pgTable(
  "chat_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["suggestion", "update"] }).notNull(),
    text: text("text").notNull(),
    // Number of messages in buddy_conversations when this was created, to place it inline.
    anchor: integer("anchor").notNull().default(0),
    status: text("status", { enum: ["unread", "seen", "acted"] }).notNull().default("unread"),
    // Chat history length when this was last put in Buddy's per-turn context. If that round
    // was never stored, history is still that long, so the next turn includes it again.
    contextAnchor: integer("context_anchor"),
    // The plan's proposal this notice describes, so an older notice is never taken as the
    // answer target for a newer time.
    proposal: integer("proposal"),
    // Hidden by Start over: no longer shown in the chat or given to Buddy as context.
    hidden: boolean("hidden").notNull().default(false),
    dedupeKey: text("dedupe_key").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_notices_user_idx").on(t.userId)],
);

// Who a plan started from chat would ask, waiting for the user to confirm (a tap on the card or a
// "yes" in a later message). Nothing reaches a friend's Buddy until a draft is sent; then it
// becomes a real plan. Kept out of `plans` so a draft is never counted as a live plan, held
// against a friend, or seen by the scout.
export const planDrafts = pgTable(
  "plan_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizerId: uuid("organizer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The chat generation it was made in: Start over makes every older draft unsendable.
    generation: integer("generation").notNull(),
    // The make_plan_with_friends call that showed it, to put the card back in place on reload.
    toolUseId: text("tool_use_id").notNull(),
    // Chat history length when it was made. Buddy may only send it from a later round, so it
    // can never confirm its own suggestion before the user has answered.
    anchor: integer("anchor").notNull(),
    status: text("status", { enum: ["pending", "sent", "cancelled", "replaced"] }).notNull().default("pending"),
    title: text("title").notNull(),
    request: jsonb("request").$type<DraftRequest>().notNull(),
    // Who's on the card, in order. Every one of them is asked when it's sent as is.
    people: jsonb("people").$type<DraftPerson[]>().notNull().default([]),
    // Names that fit more than one friend: the user picks one before it can be sent.
    questions: jsonb("questions").$type<DraftQuestion[]>().notNull().default([]),
    // Names that aren't friends on Buddy.
    unknown: jsonb("unknown").$type<string[]>().notNull().default([]),
    // Why nobody is on the card yet: Buddy found no fit, or every name was unknown.
    empty: text("empty", { enum: ["no_fit", "unknown"] }),
    // The latest send attempt's outcome as the user sees it, and how many there were.
    outcome: jsonb("outcome").$type<DraftOutcome>(),
    attempts: integer("attempts").notNull().default(0),
    planId: uuid("plan_id").references(() => plans.id, { onDelete: "set null" }),
    // A tap since Buddy's last turn that Buddy hasn't been told about yet (sent or cancelled from
    // the card), and the history length when it was last put in Buddy's context.
    tapped: boolean("tapped").notNull().default(false),
    contextAnchor: integer("context_anchor"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One draft waiting at a time, so "yes" can only ever mean one card.
    uniqueIndex("plan_drafts_one_pending").on(t.organizerId).where(sql`status = 'pending'`),
    index("plan_drafts_organizer_idx").on(t.organizerId),
  ],
);

// Claude-backed requests per user per UTC day, by route, so one account can't run up the bill.
// Counted before each request (see src/lib/usage.ts).
export const usageCounters = pgTable(
  "usage_counters",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // "places" counts Google Maps searches (src/lib/places), which have a daily limit of their own.
    kind: text("kind", { enum: ["chat", "onboarding", "places"] }).notNull(),
    day: date("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.day] })],
);
