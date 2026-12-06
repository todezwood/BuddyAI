import type { Db } from "@/lib/db";
import { hideAllNotices } from "@/lib/agents/store";
import { clearChatHistory } from "./store";

// A fresh chat with Buddy: the conversation is erased (and its generation bumped, so a reply
// still running from before can't store its turns) and every plan notice shown so far is
// hidden. Profile, card, friends, connections and the plans themselves stay.
// Used by Start over and by every new sign-in.
export async function resetChat(db: Db, userId: string) {
  await clearChatHistory(db, userId);
  await hideAllNotices(db, userId);
}

// A sign-in starts a fresh chat unless this browser was already signed in as the same person:
// the calendar and profile pages send people back through Google sign-in to reconnect their
// calendar, and that mustn't erase the chat.
export function isNewSignIn(previousUserId: string | undefined, userId: string) {
  return previousUserId !== userId;
}
