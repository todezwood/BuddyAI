import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/google";
import { buildLumaAuthUrl, createPkce, LUMA_OAUTH_COOKIE } from "@/lib/luma/oauth";
import { getSession } from "@/lib/session";

// Connects Luma to the signed-in Buddy account (it is not a way to sign in).
export async function GET() {
  const { userId } = await getSession();
  if (!userId) return NextResponse.redirect(`${appUrl()}/`);

  const state = randomBytes(16).toString("hex");
  const { verifier, challenge } = createPkce();
  (await cookies()).set(LUMA_OAUTH_COOKIE, `${state}.${verifier}.${userId}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/luma",
    maxAge: 600,
  });
  return NextResponse.redirect(buildLumaAuthUrl(state, challenge));
}
