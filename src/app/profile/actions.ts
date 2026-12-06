"use server";

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { revokeLumaToken } from "@/lib/luma/oauth";
import { deleteLumaConnection, getLumaConnection } from "@/lib/luma/store";
import { loadMusicTaste } from "@/lib/music/service";
import { deleteSpotifyData } from "@/lib/music/store";

export async function disconnectSpotify() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  await deleteSpotifyData(db, user.id);
  log("music", "spotify disconnected", { user: user.id });
  redirect("/profile");
}

export async function refreshSpotify() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  try {
    await loadMusicTaste(db, user.id, { force: true });
  } catch (error) {
    logError("music", "refreshing Spotify failed", error, { user: user.id });
    redirect("/profile?spotify=error");
  }
  redirect("/profile");
}

export async function disconnectLuma() {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  const conn = await getLumaConnection(db, user.id);
  if (conn) {
    await revokeLumaToken(conn.refreshToken ?? conn.accessToken);
    await deleteLumaConnection(db, user.id);
    log("luma", "disconnected", { user: user.id });
  }
  redirect("/profile");
}
