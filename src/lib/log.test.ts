import { afterEach, describe, expect, it, vi } from "vitest";
import { log, logError, redactSecrets } from "./log";

describe("log", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps a newline in a value from starting a second record", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("auth", "Google consent not given", { error: "access_denied\n[auth] signed in user=x" });
    const line = spy.mock.calls[0][0] as string;
    expect(line.split("\n")).toHaveLength(1);
    expect(line).toBe('[auth] Google consent not given error="access_denied\\n[auth] signed in user=x"');
  });

  it("leaves ordinary values readable", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    log("luma", "search", { user: "u1", results: 3 });
    expect(spy.mock.calls[0][0]).toBe("[luma] search user=u1 results=3");
  });
});

describe("logError", () => {
  afterEach(() => vi.restoreAllMocks());

  // The shape google-auth-library throws when a token refresh fails: the error keeps the
  // request it sent, and that request's form body holds the refresh token.
  function tokenRefreshError() {
    const error = new Error("invalid_request") as Error & Record<string, unknown>;
    error.name = "GaxiosError";
    error.status = 400;
    error.code = "400";
    error.config = {
      url: "https://oauth2.googleapis.com/token",
      data: new URLSearchParams({ refresh_token: "1//FAKE_REFRESH_TOKEN_123", grant_type: "refresh_token" }),
      headers: { Authorization: "Bearer FAKE_ACCESS_TOKEN_456789" },
    };
    error.response = { data: { error: "invalid_request" }, config: error.config };
    error.cause = new Error("connect ECONNREFUSED");
    return error;
  }

  function printed(spy: { mock: { calls: unknown[][] } }) {
    return spy.mock.calls.map((args) => args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")).join("\n");
  }

  it("never prints the request an HTTP client error carries", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("calendar", "google events failed", tokenRefreshError(), { user: "u1" });
    const out = printed(spy);
    expect(out).not.toContain("FAKE_REFRESH_TOKEN");
    expect(out).not.toContain("FAKE_ACCESS_TOKEN");
    expect(spy.mock.calls[0].every((arg) => typeof arg === "string")).toBe(true);
    expect(out).toContain("[calendar] google events failed user=u1");
    expect(out).toContain("error=GaxiosError: invalid_request error_status=400 error_code=400");
    expect(out).toContain("cause1=Error: connect ECONNREFUSED");
  });

  it("redacts a token that ended up in an error message", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("auth", "exchange failed", new Error("bad body refresh_token=1//FAKE_REFRESH_TOKEN_123&x=1 code=4/0AFAKE_AUTH_CODE_99"));
    const out = printed(spy);
    expect(out).not.toContain("FAKE_REFRESH_TOKEN");
    expect(out).not.toContain("FAKE_AUTH_CODE");
    expect(out).toContain("refresh_token=[redacted]&x=1");
  });

  it("keeps short codes and the Anthropic request id readable", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = Object.assign(new Error("Request failed with status code: 500"), { requestID: "req_123" });
    logError("chat", "round failed", error);
    const out = printed(spy);
    expect(out).toContain("status code: 500");
    expect(out).toContain("request_id=req_123");
  });
});

describe("logError with something that isn't an Error", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs an object only by its type", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("auth", "failed", { config: { data: "refresh_token=1//FAKE_REFRESH_TOKEN_123" } });
    expect(spy.mock.calls[0].join(" ")).toBe("[auth] failed error=non-Error object");
  });
});

describe("redactSecrets", () => {
  it("hides bearer tokens and OAuth fields", () => {
    expect(redactSecrets("Authorization: Bearer ya29.FAKE_ACCESS_TOKEN_456789")).toBe("Authorization: Bearer [redacted]");
    expect(redactSecrets('{"access_token":"ya29.FAKE_ACCESS_TOKEN_456789"}')).toBe('{"access_token":"[redacted]"}');
  });
});
