import { boolean, jsonb, pgTable, primaryKey, text, timestamp, integer, uuid } from "drizzle-orm/pg-core";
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
  source: text("source", {
    enum: ["luma", "partiful", "manual", "resident_advisor", "ticketmaster"],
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
  source: text("source", { enum: ["resident_advisor", "ticketmaster"] }).notNull(),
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
