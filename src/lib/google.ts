import "server-only";
import { OAuth2Client } from "google-auth-library";
import { redactSecrets } from "@/lib/log";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  // Agents only ever read free/busy blocks, never event details.
  "https://www.googleapis.com/auth/calendar.freebusy",
  // Write the agreed plan to the organizer's calendar and invite the friend.
  "https://www.googleapis.com/auth/calendar.events",
  ...(process.env.GOOGLE_ENABLE_GMAIL_SEND === "true"
    ? ["https://www.googleapis.com/auth/gmail.send"]
    : []),
];

// Every Google call gives up after this, so a slow Google can't hold a page open.
const GOOGLE_TIMEOUT_MS = 15_000;

export function appUrl() {
  // On Cloud Run (K_SERVICE is set) a missing APP_URL would send every OAuth redirect to localhost.
  if (!process.env.APP_URL && process.env.K_SERVICE) throw new Error("APP_URL is not set on this deployment.");
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env.local and fill it in.`);
  return value;
}

// Aborts everything one client sends once `ms` have passed. Not a timeout error on purpose: the
// library retries a timed-out token request twice, each with a fresh timeout, but never retries
// a request the caller aborted.
function deadline(ms: number) {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error(`Google didn't answer within ${ms / 1000}s`)), ms).unref?.();
  return controller.signal;
}

// Make a new client for each sign-in or token refresh: its deadline starts when it's made.
export function createOAuthClient() {
  return new OAuth2Client({
    clientId: requireEnv("GOOGLE_CLIENT_ID"),
    clientSecret: requireEnv("GOOGLE_CLIENT_SECRET"),
    redirectUri: `${appUrl()}/api/auth/google/callback`,
    // Token refreshes and code exchanges have no timeout by default. The per-request timeout
    // stops one attempt; the deadline bounds all of them, retries included.
    transporterOptions: { timeout: GOOGLE_TIMEOUT_MS, signal: deadline(GOOGLE_TIMEOUT_MS) },
  });
}

export function buildAuthUrl(state: string) {
  return createOAuthClient().generateAuthUrl({
    // offline + consent is what makes Google return a refresh token, which agents
    // need to act while the user is away.
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: GOOGLE_SCOPES,
    state,
  });
}

export async function exchangeCode(code: string) {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code).catch((error: unknown) => {
    throw googleRequestError("token exchange", error);
  });
  if (!tokens.id_token) throw new Error("Google did not return an id_token");
  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: requireEnv("GOOGLE_CLIENT_ID"),
  });
  const payload = ticket.getPayload();
  if (!payload?.email) throw new Error("Google account has no email");
  // Users are matched by email, so an address Google hasn't verified must not sign anyone in.
  if (payload.email_verified !== true) throw new GoogleEmailNotVerified("Google account email is not verified");
  return {
    email: payload.email.toLowerCase(),
    name: payload.name ?? payload.email,
    pictureUrl: payload.picture ?? null,
    refreshToken: tokens.refresh_token ?? null,
    scopes: tokens.scope ?? null,
  };
}

// The stored Google grant is gone or too narrow; the user has to sign in with Google again.
export class GoogleReconnectNeeded extends Error {}

// Signing in again won't help until the person verifies their email with Google.
export class GoogleEmailNotVerified extends Error {}

// google-auth-library's errors keep the request they sent: for a token refresh or a code
// exchange, that's a form body with the refresh token or the authorization code in it. Anything
// that logs or rethrows the raw error can leak it, so callers only ever get this plain Error,
// with the status, code and message and nothing else.
function googleRequestError(what: string, error: unknown) {
  const detail = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  const status = typeof detail?.status === "number" ? ` ${detail.status}` : "";
  const code = typeof detail?.code === "string" || typeof detail?.code === "number" ? ` (${detail.code})` : "";
  const message = typeof detail?.message === "string" ? `: ${redactSecrets(detail.message)}` : "";
  return new Error(`Google ${what} failed${status}${code}${message}`);
}

export async function accessTokenFor(refreshToken: string) {
  const client = createOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  let token: string | null | undefined;
  try {
    ({ token } = await client.getAccessToken());
  } catch (error) {
    // Revoked or expired refresh token.
    if (String(error).includes("invalid_grant")) throw new GoogleReconnectNeeded("invalid_grant");
    throw googleRequestError("token refresh", error);
  }
  if (!token) throw new Error("Could not refresh Google access token");
  return token;
}

// An event on the user's own primary calendar, as Google returns it.
export type GoogleCalendarEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  // Timed events have dateTime; all-day events have date (YYYY-MM-DD, end exclusive).
  start: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
};

// DISPLAY ONLY: this feeds the user's own Calendar tab. The results are never stored and
// never handed to an agent as a tool. Agents only ever see free/busy (getFreeBusy).
// Reads the primary calendar only; listing other calendars needs another scope.
export async function listCalendarEvents(
  refreshToken: string,
  timeMin: Date,
  timeMax: Date,
): Promise<GoogleCalendarEvent[]> {
  return fetchCalendarEvents(await accessTokenFor(refreshToken), timeMin, timeMax);
}

export async function fetchCalendarEvents(
  accessToken: string,
  timeMin: Date,
  timeMax: Date,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleCalendarEvent[]> {
  const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  url.searchParams.set("timeMin", timeMin.toISOString());
  url.searchParams.set("timeMax", timeMax.toISOString());
  // Expand recurring events into their instances, in time order.
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", "250");
  url.searchParams.set(
    "fields",
    "items(id,status,summary,description,location,htmlLink,start,end)",
  );
  const res = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text();
    // Signing in again only helps when the grant is bad or too narrow. Other 403s (Calendar
    // API not enabled, rate limits) are plain errors, so the user isn't sent round in circles.
    const scopeProblem = /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(body);
    if (res.status === 401 || (res.status === 403 && scopeProblem)) {
      throw new GoogleReconnectNeeded(`events.list ${res.status}: ${body}`);
    }
    throw new Error(`events.list failed: ${res.status} ${body}`);
  }
  const data = (await res.json()) as { items?: GoogleCalendarEvent[] };
  return (data.items ?? []).filter((e) => e.status !== "cancelled");
}

export type BusyBlock = { start: string; end: string };

export async function getFreeBusy(
  refreshToken: string,
  timeMin: Date,
  timeMax: Date,
): Promise<BusyBlock[]> {
  const token = await accessTokenFor(refreshToken);
  const res = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      items: [{ id: "primary" }],
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`freeBusy failed: ${res.status} ${await res.text()}`);
  const data = (await res.json()) as {
    calendars: Record<string, { busy: BusyBlock[] }>;
  };
  return data.calendars.primary?.busy ?? [];
}

export async function createCalendarEvent(
  refreshToken: string,
  event: {
    summary: string;
    description?: string;
    location?: string;
    start: Date;
    end: Date;
    attendeeEmails: string[];
  },
) {
  const token = await accessTokenFor(refreshToken);
  const res = await fetch(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        summary: event.summary,
        description: event.description,
        location: event.location,
        start: { dateTime: event.start.toISOString() },
        end: { dateTime: event.end.toISOString() },
        attendees: event.attendeeEmails.map((email) => ({ email })),
      }),
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    },
  );
  if (!res.ok) throw new Error(`events.insert failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { id: string; htmlLink: string };
}
