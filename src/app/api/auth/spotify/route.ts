import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/google";
import { getSession } from "@/lib/session";
import { buildSpotifyAuthUrl } from "@/lib/spotify";

// Connects Spotify to the signed-in Buddy account (it is not a way to sign in).
export async function GET() {
  const { userId } = await getSession();
  if (!userId) return NextResponse.redirect(`${appUrl()}/`);

  const state = randomBytes(16).toString("hex");
  (await cookies()).set("buddy_spotify_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  return NextResponse.redirect(buildSpotifyAuthUrl(state));
}
