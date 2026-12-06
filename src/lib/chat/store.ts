import { eq, sql } from "drizzle-orm";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { schema, type Db } from "@/lib/db";

export async function getChatHistory(db: Db, userId: string): Promise<BetaMessageParam[]> {
  const [row] = await db
    .select({ messages: schema.buddyConversations.messages })
    .from(schema.buddyConversations)
    .where(eq(schema.buddyConversations.userId, userId));
  return row?.messages ?? [];
}

// Append-only: a whole round (the user's message through Buddy's final reply) is added in one
// statement, and earlier turns are never rewritten, which keeps Claude's thinking blocks valid.
export async function appendChatTurns(db: Db, userId: string, turns: BetaMessageParam[]) {
  if (!turns.length) return;
  const json = JSON.stringify(turns);
  await db
    .insert(schema.buddyConversations)
    .values({ userId, messages: turns })
    .onConflictDoUpdate({
      target: schema.buddyConversations.userId,
      set: {
        messages: sql`${schema.buddyConversations.messages} || ${json}::jsonb`,
        updatedAt: sql`now()`,
      },
    });
}

// "Start over": erases the whole conversation. The only change to history that isn't an
// append, and safe for the same reason: nothing earlier is left for Claude to check against.
export async function clearChatHistory(db: Db, userId: string) {
  await db.delete(schema.buddyConversations).where(eq(schema.buddyConversations.userId, userId));
}
