import "server-only";
import { appUrl } from "./google";
import { mergeTaste, type SpotifyArtist } from "./music/taste";

// Spotify Web API, Development Mode (Feb 2026 rules): at most 5 users, each allowlisted
// by email in the Spotify dashboard, and the app owner needs Premium. `localhost` is not
// an accepted redirect URI, so Spotify is connected on the HTTPS deploy.
export const SPOTIFY_SCOPES = ["user-top-read", "user-follow-read"];

const ACCOUNTS = "https://accounts.spotify.com";
const API = "https://api.spotify.com/v1";

function requireEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}. Copy .env.example to .env.local and fill it in.`);
  return value;
}

export function spotifyRedirectUri() {
  return `${appUrl()}/api/auth/spotify/callback`;
}

export function buildSpotifyAuthUrl(state: string) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: requireEnv("SPOTIFY_CLIENT_ID"),
    scope: SPOTIFY_SCOPES.join(" "),
    redirect_uri: spotifyRedirectUri(),
    state,
  });
  return `${ACCOUNTS}/authorize?${params}`;
}

// The stored refresh token no longer works (revoked, expired after 6 months, or the app
// was removed): the user has to connect Spotify again.
export class SpotifyReconnectNeeded extends Error {
  constructor() {
    super("Spotify access expired or was revoked. Reconnect Spotify.");
    this.name = "SpotifyReconnectNeeded";
  }
}

// Development Mode answers 403 for accounts that aren't on the app's allowlist.
export class SpotifyNotAllowlisted extends Error {
  constructor() {
    super("This Spotify account isn't on Buddy's Spotify allowlist yet.");
    this.name = "SpotifyNotAllowlisted";
  }
}

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  scope?: string;
  expires_in: number;
};

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  const basic = Buffer.from(
    `${requireEnv("SPOTIFY_CLIENT_ID")}:${requireEnv("SPOTIFY_CLIENT_SECRET")}`,
  ).toString("base64");
  const res = await fetch(`${ACCOUNTS}/api/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 400 && text.includes("invalid_grant")) throw new SpotifyReconnectNeeded();
    throw new Error(`Spotify token request failed: ${res.status} ${text}`);
  }
  return (await res.json()) as TokenResponse;
}

async function spotifyGet<T>(accessToken: string, path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 403) throw new SpotifyNotAllowlisted();
  if (res.status === 401) throw new SpotifyReconnectNeeded();
  if (!res.ok) throw new Error(`Spotify GET ${path} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function exchangeSpotifyCode(code: string) {
  const tokens = await tokenRequest(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: spotifyRedirectUri(),
    }),
  );
  if (!tokens.refresh_token) throw new Error("Spotify did not return a refresh token");
  const me = await spotifyGet<{ id: string; display_name?: string | null }>(tokens.access_token, "/me");
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    scopes: tokens.scope ?? SPOTIFY_SCOPES.join(" "),
    spotifyUserId: me.id,
    displayName: me.display_name ?? null,
  };
}

// Access tokens last an hour, so fetch a fresh one each time (like Google's
// accessTokenFor). Spotify may rotate the refresh token; when it doesn't, keep the old one.
export async function spotifyAccessTokenFor(refreshToken: string) {
  const tokens = await tokenRequest(
    new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  );
  return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token ?? refreshToken };
}

const FOLLOWED_PAGE_LIMIT = 4; // up to 200 followed artists

export async function fetchMusicTaste(refreshToken: string) {
  const { accessToken, refreshToken: nextRefreshToken } = await spotifyAccessTokenFor(refreshToken);

  const ranges = ["short_term", "medium_term", "long_term"] as const;
  const topLists = await Promise.all(
    ranges.map(async (range) => ({
      source: range,
      artists: (
        await spotifyGet<{ items: SpotifyArtist[] }>(
          accessToken,
          `/me/top/artists?time_range=${range}&limit=50`,
        )
      ).items,
    })),
  );

  // Followed artists are a bonus: if Spotify restricts this endpoint for Development Mode
  // apps, keep the top lists rather than failing (its 403 must not read as "not allowlisted").
  const followed: SpotifyArtist[] = [];
  try {
    let after: string | null = null;
    for (let page = 0; page < FOLLOWED_PAGE_LIMIT; page++) {
      const query = new URLSearchParams({ type: "artist", limit: "50", ...(after ? { after } : {}) });
      const body: { artists: { items: SpotifyArtist[]; cursors?: { after?: string | null } } } =
        await spotifyGet(accessToken, `/me/following?${query}`);
      followed.push(...body.artists.items);
      after = body.artists.cursors?.after ?? null;
      if (!after) break;
    }
  } catch (error) {
    console.warn("Reading followed Spotify artists failed; using top artists only", error);
  }

  return {
    artists: mergeTaste([...topLists, { source: "followed", artists: followed }]),
    refreshToken: nextRefreshToken,
  };
}
