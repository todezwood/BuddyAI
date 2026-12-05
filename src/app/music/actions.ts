"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadMusicTaste } from "@/lib/music/service";
import { deleteSpotifyData } from "@/lib/music/store";

export async function disconnectSpotify() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  await deleteSpotifyData(db, user.id);
  redirect("/music");
}

export async function refreshSpotify() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  try {
    await loadMusicTaste(db, user.id, { force: true });
  } catch (error) {
    console.error("Refreshing Spotify failed", error);
    redirect("/music?spotify=error");
  }
  redirect("/music");
}
