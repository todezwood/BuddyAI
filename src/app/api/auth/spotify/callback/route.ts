import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/google";
import { loadMusicTaste } from "@/lib/music/service";
import { saveSpotifyConnection } from "@/lib/music/store";
import { getSession } from "@/lib/session";
import { exchangeSpotifyCode, SpotifyNotAllowlisted } from "@/lib/spotify";
import { logError } from "@/lib/log";

// Spotify lives under Profile → Connected apps; ?spotify= picks the notice shown there.
function backToProfile(status: string) {
  return NextResponse.redirect(`${appUrl()}/profile?spotify=${encodeURIComponent(status)}`);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get("buddy_spotify_state")?.value;
  cookieStore.set("buddy_spotify_state", "", { path: "/", maxAge: 0 });

  const { userId } = await getSession();
  if (!userId) return NextResponse.redirect(`${appUrl()}/`);

  // e.g. access_denied when the user clicks Cancel on Spotify's consent screen.
  if (url.searchParams.get("error")) return backToProfile("denied");
  if (!code || !state || state !== expectedState) return backToProfile("invalid_state");

  try {
    const spotify = await exchangeSpotifyCode(code);
    await saveSpotifyConnection(db, userId, {
      spotifyUserId: spotify.spotifyUserId,
      refreshToken: spotify.refreshToken,
      scopes: spotify.scopes,
    });
  } catch (error) {
    if (error instanceof SpotifyNotAllowlisted) return backToProfile("not_allowlisted");
    logError("music", "connecting Spotify failed", error);
    return backToProfile("error");
  }

  // Read the artists right away so Profile and Calendar have them; a failure here is not fatal.
  // A read that fails outright is fine (the connection is saved; Profile retries), but a
  // reconnect or allowlist answer means it isn't really connected, so say that instead.
  try {
    const taste = await loadMusicTaste(db, userId, { force: true });
    if (taste.status === "reconnect" || taste.status === "not_connected") return backToProfile("error");
    if (taste.status === "not_allowlisted") return backToProfile("not_allowlisted");
  } catch (error) {
    logError("music", "first Spotify read failed", error);
  }
  return backToProfile("connected");
}
