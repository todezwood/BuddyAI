import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { appUrl } from "@/lib/google";

// Endpoints from https://api.luma.com/.well-known/oauth-authorization-server (checked
// 2026-12-05). Luma has no client registration: the client_id is the URL of a JSON document
// describing Buddy (a "client ID metadata document"), which Luma fetches, so it must be
// publicly reachable. Buddy is a public client: PKCE instead of a client secret.
export const LUMA_ISSUER = "https://api.luma.com";
export const LUMA_AUTHORIZE_URL = "https://luma.com/oauth/consent?credential_type=personal";
export const LUMA_TOKEN_URL = "https://api.luma.com/oauth/token";
export const LUMA_REVOKE_URL = "https://api.luma.com/oauth/revoke";
export const LUMA_MCP_URL = "https://mcp.luma.com";

// Holds the sign-in state and PKCE verifier between the redirect to Luma and the callback.
export const LUMA_OAUTH_COOKIE = "buddy_luma_oauth";

export function lumaClientId(base = appUrl()) {
  return `${base}/oauth/luma-client.json`;
}

export function lumaRedirectUri(base = appUrl()) {
  return `${base}/api/auth/luma/callback`;
}

export function lumaClientMetadata(base = appUrl()) {
  return {
    client_id: lumaClientId(base),
    client_name: "Buddy",
    client_uri: base,
    redirect_uris: [lumaRedirectUri(base)],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

export function createPkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

// The authorize endpoint already carries a query string, so parameters are added to it
// rather than appended with "?".
export function buildLumaAuthUrl(state: string, challenge: string, base = appUrl()) {
  const url = new URL(LUMA_AUTHORIZE_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", lumaClientId(base));
  url.searchParams.set("redirect_uri", lumaRedirectUri(base));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("resource", LUMA_MCP_URL);
  return url.toString();
}

// The refresh token stopped working (revoked or expired): the user has to connect again.
export class LumaReconnectNeeded extends Error {
  constructor() {
    super("Luma access expired or was revoked. Reconnect Luma.");
    this.name = "LumaReconnectNeeded";
  }
}

export type LumaTokens = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scope: string | null;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
};

async function tokenRequest(params: Record<string, string>): Promise<LumaTokens> {
  const res = await fetch(LUMA_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: lumaClientId(), resource: LUMA_MCP_URL, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 400 && text.includes("invalid_grant")) throw new LumaReconnectNeeded();
    throw new Error(`Luma token request failed: ${res.status} ${text.slice(0, 300)}`);
  }
  const body = (await res.json()) as TokenResponse;
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    expiresAt: body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null,
    scope: body.scope ?? null,
  };
}

export function exchangeLumaCode(code: string, verifier: string) {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: lumaRedirectUri(),
    code_verifier: verifier,
  });
}

export function refreshLumaTokens(refreshToken: string) {
  return tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
}

// Best effort: disconnecting still forgets the tokens if Luma can't be reached.
export async function revokeLumaToken(token: string) {
  await fetch(LUMA_REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: lumaClientId(), token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}
