"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { cardLimitProblem } from "@/lib/profile/schemas";
import { draftFriendCard, extractFullProfile, visibleLines } from "@/lib/onboarding/interview";
import {
  approveCard,
  getConversation,
  getOnboardingStage,
  saveDraftCard,
  saveFullProfile,
} from "@/lib/profile/store";

export type ActionState = { error: string | null };

const MIN_ANSWERS = 3;

// Turns the interview into the private Full Profile, then drafts the Friend Card for review.
export async function finishInterview(): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  if ((await getOnboardingStage(db, user.id)) !== "interview") redirect("/onboarding/card");

  const messages = await getConversation(db, user.id);
  const answers = visibleLines(messages).filter((line) => line.role === "user").length;
  if (answers < MIN_ANSWERS) {
    return { error: `Answer at least ${MIN_ANSWERS} questions first so Buddy has something to go on.` };
  }

  try {
    const profile = await extractFullProfile(messages, user.city);
    await saveFullProfile(db, user.id, profile);
    await saveDraftCard(db, user.id, await draftFriendCard(profile));
    log("onboarding", "interview finished", { user: user.id, answers });
  } catch (error) {
    logError("onboarding", "finishing interview failed", error, { user: user.id });
    return { error: "Buddy couldn't build your profile just now. Please try again." };
  }
  redirect("/onboarding/card");
}

export async function approveFriendCard(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  let input: unknown;
  try {
    input = JSON.parse(String(formData.get("card") ?? ""));
    await approveCard(db, user.id, input);
    log("onboarding", "Friend Card approved", { user: user.id });
  } catch (error) {
    const tooLong = cardLimitProblem(input);
    if (tooLong) return { error: tooLong };
    logError("onboarding", "approving Friend Card failed", error, { user: user.id });
    return { error: "That card didn't look right. Check the fields and try again." };
  }
  redirect("/");
}
