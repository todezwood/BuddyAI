import { describe, expect, it } from "vitest";
import { parseSearchResult } from "./mcp";

const entry = {
  api_id: "evt-1",
  name: "Warehouse rave",
  url: "https://luma.com/abc",
  start_at: "2026-12-20T06:00:00.000Z",
  timezone: "America/Los_Angeles",
  geo_address_info: { mode: "obfuscated", sublocality: "SoMa" },
  ticket_info: { is_free: false, is_sold_out: false, price: { cents: 1500, currency: "usd" } },
};
const body = { resolved_location: { formatted_address: "San Francisco, CA, USA" }, entries: [entry, { name: "no id" }] };

describe("parseSearchResult", () => {
  it("reads a JSON text result and skips entries missing the basics", () => {
    const found = parseSearchResult({ content: [{ type: "text", text: JSON.stringify(body) }] });
    expect(found.resolvedLocation).toBe("San Francisco, CA, USA");
    expect(found.events.map((e) => e.api_id)).toEqual(["evt-1"]);
    expect(found.events[0].ticket_info?.price?.cents).toBe(1500);
  });

  it("reads structured content", () => {
    const found = parseSearchResult({ content: [], structuredContent: body });
    expect(found.events).toHaveLength(1);
  });

  it("throws on a tool error", () => {
    expect(() => parseSearchResult({ isError: true, content: [{ type: "text", text: "bad location" }] })).toThrow(
      "bad location",
    );
  });
});
