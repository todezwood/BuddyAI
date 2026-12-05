import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl, exchangeCode } from "@/lib/google";
import { db, schema } from "@/lib/db";
import { setSession } from "@/lib/session";
import { getOnboardingStage } from "@/lib/profile/store";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get("buddy_oauth_state")?.value;
  cookieStore.set("buddy_oauth_state", "", { path: "/", maxAge: 0 });

  if (url.searchParams.get("error")) {
    return NextResponse.redirect(`${appUrl()}/?error=${encodeURIComponent(url.searchParams.get("error")!)}`);
  }
  if (!code || !state || state !== expectedState) {
    return NextResponse.redirect(`${appUrl()}/?error=invalid_state`);
  }

  const google = await exchangeCode(code);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: google.email,
      name: google.name,
      pictureUrl: google.pictureUrl,
      googleRefreshToken: google.refreshToken,
      grantedScopes: google.scopes,
    })
    .onConflictDoUpdate({
      target: schema.users.email,
      set: {
        name: google.name,
        pictureUrl: google.pictureUrl,
        grantedScopes: google.scopes,
        // Google only returns a refresh token on consent; keep the old one otherwise.
        ...(google.refreshToken ? { googleRefreshToken: google.refreshToken } : {}),
      },
    })
    .returning({ id: schema.users.id });

  await setSession({ userId: user.id });
  const stage = await getOnboardingStage(db, user.id);
  return NextResponse.redirect(`${appUrl()}${stage === "done" ? "/" : "/onboarding"}`);
}
