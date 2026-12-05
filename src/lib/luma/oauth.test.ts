import { describe, expect, it } from "vitest";
import { buildLumaAuthUrl, createPkce, lumaClientMetadata, LUMA_MCP_URL } from "./oauth";
import { createHash } from "node:crypto";

const BASE = "https://buddy.example.com";

describe("Luma OAuth", () => {
  it("keeps the personal credential type and adds PKCE, state and the MCP resource", () => {
    const url = new URL(buildLumaAuthUrl("state123", "challenge456", BASE));
    expect(url.origin + url.pathname).toBe("https://luma.com/oauth/consent");
    expect(url.searchParams.get("credential_type")).toBe("personal");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe(`${BASE}/oauth/luma-client.json`);
    expect(url.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/luma/callback`);
    expect(url.searchParams.get("state")).toBe("state123");
    expect(url.searchParams.get("code_challenge")).toBe("challenge456");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("resource")).toBe(LUMA_MCP_URL);
  });

  it("serves metadata whose client_id is its own URL and whose redirect matches the callback", () => {
    const meta = lumaClientMetadata(BASE);
    expect(meta.client_id).toBe(`${BASE}/oauth/luma-client.json`);
    expect(meta.redirect_uris).toEqual([`${BASE}/api/auth/luma/callback`]);
    expect(meta.token_endpoint_auth_method).toBe("none");
  });

  it("derives the S256 challenge from the verifier", () => {
    const { verifier, challenge } = createPkce();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
  });
});
