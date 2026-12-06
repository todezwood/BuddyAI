"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { resetChat } from "@/lib/chat/reset";
import { db } from "@/lib/db";
import { log } from "@/lib/log";

// Erases this user's chat with Buddy, plan notices included, so nothing from before carries
// over. Their profile, card, friends, connections and plans stay; Buddy can list the plans
// when asked.
export async function startOver() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  await resetChat(db, user.id);
  log("chat", "cleared", { user: user.id });
  refresh();
}
