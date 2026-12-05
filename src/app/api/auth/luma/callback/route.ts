import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/google";
import { log, logError } from "@/lib/log";
import { listLumaTools } from "@/lib/luma/mcp";
import { exchangeLumaCode, LUMA_ISSUER, LUMA_OAUTH_COOKIE } from "@/lib/luma/oauth";
import { saveLumaConnection } from "@/lib/luma/store";
import { getSession } from "@/lib/session";

// Luma lives under Profile → Connected apps; ?luma= picks the notice shown there.
function backToProfile(status: string) {
  return NextResponse.redirect(`${appUrl()}/profile?luma=${encodeURIComponent(status)}`);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const [expectedState, verifier, startedBy] = (cookieStore.get(LUMA_OAUTH_COOKIE)?.value ?? "").split(".");
  cookieStore.set(LUMA_OAUTH_COOKIE, "", { path: "/api/auth/luma", maxAge: 0 });

  const { userId } = await getSession();
  if (!userId) return NextResponse.redirect(`${appUrl()}/`);

  const error = url.searchParams.get("error");
  if (error) {
    log("luma", "consent not given", { user: userId, error });
    return backToProfile("denied");
  }
  // The connection must finish under the same Buddy account that started it.
  if (!code || !state || !verifier || state !== expectedState || startedBy !== userId) {
    log("luma", "callback state mismatch", { user: userId });
    return backToProfile("invalid_state");
  }
  // Luma says it sends `iss` (RFC 9207), which guards against a code from another server.
  const iss = url.searchParams.get("iss");
  if (iss !== LUMA_ISSUER) {
    log("luma", "callback issuer mismatch", { user: userId, iss: iss ?? "missing" });
    return backToProfile("error");
  }

  try {
    await saveLumaConnection(db, userId, await exchangeLumaCode(code, verifier));
  } catch (err) {
    logError("luma", "connect failed", err, { user: userId });
    return backToProfile("error");
  }

  // Record what this account can call, to confirm the search tool is there.
  try {
    const tools = await listLumaTools(db, userId);
    log("luma", "connected", { user: userId, tools: tools.map((tool) => tool.name).join(",") });
  } catch (err) {
    logError("luma", "listing tools after connect failed", err, { user: userId });
  }
  return backToProfile("connected");
}
