import "server-only";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { sealData, unsealData } from "iron-session";

export type SessionData = { userId?: string };

const COOKIE_NAME = "buddy_session";
const MAX_AGE = 60 * 60 * 24 * 14;

function password() {
  const value = process.env.SESSION_PASSWORD;
  if (!value || value.length < 32) {
    throw new Error("SESSION_PASSWORD must be set and at least 32 characters");
  }
  return value;
}

export async function getSession(): Promise<SessionData> {
  const cookie = (await cookies()).get(COOKIE_NAME)?.value;
  if (!cookie) return {};
  // unsealData checks expiry against the current time, which must happen at request time.
  await io();
  try {
    return await unsealData<SessionData>(cookie, { password: password(), ttl: MAX_AGE });
  } catch {
    return {};
  }
}

export async function setSession(data: SessionData) {
  const sealed = await sealData(data, { password: password(), ttl: MAX_AGE });
  (await cookies()).set(COOKIE_NAME, sealed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function clearSession() {
  (await cookies()).set(COOKIE_NAME, "", { path: "/", maxAge: 0 });
}
