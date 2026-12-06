"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { acceptFriend, removeConnection, requestFriend } from "@/lib/friends/store";

export type AddFriendState = { message: string | null; ok: boolean };

const Email = z.email();

export async function addFriend(_prev: AddFriendState, formData: FormData): Promise<AddFriendState> {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  const email = Email.safeParse(String(formData.get("email") ?? "").trim());
  if (!email.success) return { ok: false, message: "That doesn't look like an email address." };

  const result = await requestFriend(db, user.id, email.data);
  refresh();
  switch (result.kind) {
    case "sent":
      return { ok: true, message: `Request sent to ${result.name}.` };
    case "accepted":
      return { ok: true, message: `${result.name} had already asked, so you're now friends.` };
    case "already_friends":
      return { ok: true, message: `You and ${result.name} are already friends.` };
    case "already_requested":
      return { ok: true, message: `You already asked ${result.name}. Waiting on them.` };
    case "self":
      return { ok: false, message: "That's you." };
    case "not_on_buddy":
      return { ok: false, message: "No one with that email is on Buddy yet. Ask them to sign up, then try again." };
  }
}

const OtherId = z.uuid();

export async function accept(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const other = OtherId.parse(formData.get("userId"));
  await acceptFriend(db, user.id, other);
  refresh();
}

export async function remove(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const other = OtherId.parse(formData.get("userId"));
  await removeConnection(db, user.id, other);
  refresh();
}
