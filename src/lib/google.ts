import "server-only";
import { OAuth2Client } from "google-auth-library";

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

export function appUrl() {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env.local and fill it in.`);
  return value;
}

export function createOAuthClient() {
  return new OAuth2Client({
    clientId: requireEnv("GOOGLE_CLIENT_ID"),
    clientSecret: requireEnv("GOOGLE_CLIENT_SECRET"),
    redirectUri: `${appUrl()}/api/auth/google/callback`,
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
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new Error("Google did not return an id_token");
  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: requireEnv("GOOGLE_CLIENT_ID"),
  });
  const payload = ticket.getPayload();
  if (!payload?.email) throw new Error("Google account has no email");
  return {
    email: payload.email.toLowerCase(),
    name: payload.name ?? payload.email,
    pictureUrl: payload.picture ?? null,
    refreshToken: tokens.refresh_token ?? null,
    scopes: tokens.scope ?? null,
  };
}

async function accessTokenFor(refreshToken: string) {
  const client = createOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const { token } = await client.getAccessToken();
  if (!token) throw new Error("Could not refresh Google access token");
  return token;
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
    },
  );
  if (!res.ok) throw new Error(`events.insert failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { id: string; htmlLink: string };
}
