"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { clearChatHistory } from "@/lib/chat/store";
import { db } from "@/lib/db";
import { log } from "@/lib/log";

// Erases this user's chat with Buddy. Their profile, card, friends and connections stay.
export async function startOver() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  await clearChatHistory(db, user.id);
  log("chat", "cleared", { user: user.id });
  refresh();
}
