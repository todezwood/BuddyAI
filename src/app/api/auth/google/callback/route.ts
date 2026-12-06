import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl, exchangeCode, GoogleEmailNotVerified } from "@/lib/google";
import { db, schema } from "@/lib/db";
import { log, logError } from "@/lib/log";
import { getSession, setSession } from "@/lib/session";
import { isNewSignIn, resetChat } from "@/lib/chat/reset";
import { getOnboardingStage } from "@/lib/profile/store";

// Signed-in people only come here to reconnect Calendar. The landing page would send them straight
// back into the app without the message, so their errors are shown on Profile instead.
async function failed(error: string) {
  const { userId } = await getSession();
  const path = userId ? "/profile?google=" : "/?error=";
  return NextResponse.redirect(`${appUrl()}${path}${encodeURIComponent(error)}`);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get("buddy_oauth_state")?.value;
  cookieStore.set("buddy_oauth_state", "", { path: "/", maxAge: 0 });

  if (url.searchParams.get("error")) {
    log("auth", "Google consent not given", { error: url.searchParams.get("error") });
    return failed(url.searchParams.get("error")!);
  }
  if (!code || !state || state !== expectedState) {
    log("auth", "Google callback state mismatch");
    return failed("invalid_state");
  }

  let google: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    google = await exchangeCode(code);
  } catch (error) {
    if (error instanceof GoogleEmailNotVerified) {
      log("auth", "Google email not verified");
      return failed("email_unverified");
    }
    logError("auth", "Google code exchange failed", error);
    return failed("google_failed");
  }
  // Who this browser was signed in as before, if anyone: reconnecting Google while signed in
  // keeps the chat; any other sign-in starts a fresh one.
  const previous = (await getSession()).userId;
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

  const freshChat = isNewSignIn(previous, user.id);
  if (freshChat) await resetChat(db, user.id);
  await setSession({ userId: user.id });
  log("auth", "signed in", { user: user.id, refresh_token_received: Boolean(google.refreshToken), fresh_chat: freshChat });
  const stage = await getOnboardingStage(db, user.id);
  return NextResponse.redirect(`${appUrl()}${stage === "done" ? "/" : "/onboarding"}`);
}
