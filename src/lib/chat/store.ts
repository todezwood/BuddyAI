import { eq, sql } from "drizzle-orm";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { schema, type Db } from "@/lib/db";

const conversations = schema.buddyConversations;

// The database, or a transaction on it.
type Exec = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

export async function getChatHistory(db: Db, userId: string): Promise<BetaMessageParam[]> {
  return (await getChatState(db, userId)).messages;
}

// The history plus its generation, which a round hands back to appendChatTurns so it isn't
// stored into a conversation that was erased while it ran.
export async function getChatState(db: Db, userId: string) {
  const [row] = await db
    .select({ messages: conversations.messages, generation: conversations.generation })
    .from(conversations)
    .where(eq(conversations.userId, userId));
  return { messages: row?.messages ?? [], generation: row?.generation ?? 0 };
}

// Append-only: a whole round (the user's message through Buddy's final reply) is added in one
// statement, and earlier turns are never rewritten, which keeps Claude's thinking blocks valid.
// With a generation, the append happens only if no Start over came after the round began;
// returns false when it was skipped.
export async function appendChatTurns(
  db: Db,
  userId: string,
  turns: BetaMessageParam[],
  generation?: number,
): Promise<boolean> {
  if (!turns.length) return true;
  const json = JSON.stringify(turns);
  const stored = await db
    .insert(conversations)
    .values({ userId, messages: turns, generation: generation ?? 0 })
    .onConflictDoUpdate({
      target: conversations.userId,
      set: { messages: sql`${conversations.messages} || ${json}::jsonb`, updatedAt: sql`now()` },
      where: generation === undefined ? undefined : eq(conversations.generation, generation),
    })
    .returning({ userId: conversations.userId });
  return stored.length > 0;
}

// "Start over": erases the whole conversation and moves to a new generation, so rounds still
// running from before can't bring their turns back. The only change to history that isn't an
// append, and safe for the same reason: nothing earlier is left for Claude to check against.
export async function clearChatHistory(exec: Exec, userId: string) {
  await exec
    .insert(conversations)
    .values({ userId, messages: [], generation: 1 })
    .onConflictDoUpdate({
      target: conversations.userId,
      set: { messages: sql`'[]'::jsonb`, generation: sql`${conversations.generation} + 1`, updatedAt: sql`now()` },
    });
}
