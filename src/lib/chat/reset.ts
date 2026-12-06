import type { Db } from "@/lib/db";
import { resetDrafts } from "@/lib/agents/drafts";
import { hideAllNotices } from "@/lib/agents/store";
import { clearChatHistory } from "./store";

// A fresh chat with Buddy: the conversation is erased (and its generation bumped, so a reply
// still running from before can't store its turns) and every plan notice shown so far is
// hidden, and no plan card waiting to be confirmed can be sent any more. Profile, card, friends,
// connections and the plans themselves stay.
// Used by Start over and by every new sign-in.
// One transaction, so a chat reply running in another browser sees either the old chat (and
// its old generation, so its reply isn't stored) or the fresh one with every notice already
// hidden, never the new generation with old notices; and a failure leaves nothing half-reset.
export async function resetChat(db: Db, userId: string) {
  await db.transaction(async (tx) => {
    await clearChatHistory(tx, userId);
    await hideAllNotices(tx, userId);
    await resetDrafts(tx, userId);
  });
}

// A sign-in starts a fresh chat unless this browser was already signed in as the same person:
// the calendar and profile pages send people back through Google sign-in to reconnect their
// calendar, and that mustn't erase the chat.
export function isNewSignIn(previousUserId: string | undefined, userId: string) {
  return previousUserId !== userId;
}
