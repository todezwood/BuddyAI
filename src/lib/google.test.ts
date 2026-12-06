import { describe, expect, it, vi } from "vitest";
import { fetchCalendarEvents, GoogleReconnectNeeded } from "./google";

const MIN = new Date("2026-11-28T00:00:00Z");
const MAX = new Date("2027-01-04T00:00:00Z");

describe("fetchCalendarEvents", () => {
  it("asks for expanded instances of the primary calendar in the window, and drops cancelled ones", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        items: [
          { id: "a", summary: "Dinner", start: { dateTime: "2026-12-19T19:00:00-08:00" } },
          { id: "b", status: "cancelled", start: { dateTime: "2026-12-19T19:00:00-08:00" } },
        ],
      }),
    );
    const events = await fetchCalendarEvents("token", MIN, MAX, fetchImpl as unknown as typeof fetch);
    expect(events.map((e) => e.id)).toEqual(["a"]);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe("/calendar/v3/calendars/primary/events");
    expect(url.searchParams.get("singleEvents")).toBe("true");
    expect(url.searchParams.get("orderBy")).toBe("startTime");
    expect(url.searchParams.get("timeMin")).toBe(MIN.toISOString());
    expect(url.searchParams.get("timeMax")).toBe(MAX.toISOString());
    expect(init.headers).toEqual({ Authorization: "Bearer token" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [401, "Invalid Credentials"],
    [403, '{"error":{"errors":[{"reason":"insufficientPermissions"}]}}'],
  ])("turns a %i (%s) into a reconnect prompt", async (status, body) => {
    const fetchImpl = vi.fn(async () => new Response(body, { status }));
    await expect(fetchCalendarEvents("token", MIN, MAX, fetchImpl as unknown as typeof fetch)).rejects.toBeInstanceOf(
      GoogleReconnectNeeded,
    );
  });

  it("doesn't ask to reconnect when the Calendar API is switched off", async () => {
    const body = '{"error":{"code":403,"errors":[{"reason":"accessNotConfigured"}],"status":"PERMISSION_DENIED"}}';
    const fetchImpl = vi.fn(async () => new Response(body, { status: 403 }));
    const error = await fetchCalendarEvents("token", MIN, MAX, fetchImpl as unknown as typeof fetch).catch((e) => e);
    expect(error).not.toBeInstanceOf(GoogleReconnectNeeded);
    expect(String(error)).toContain("accessNotConfigured");
  });

  it("throws a plain error on a server failure", async () => {
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 500 }));
    const error = await fetchCalendarEvents("token", MIN, MAX, fetchImpl as unknown as typeof fetch).catch((e) => e);
    expect(error).not.toBeInstanceOf(GoogleReconnectNeeded);
    expect(String(error)).toContain("500");
  });
});
