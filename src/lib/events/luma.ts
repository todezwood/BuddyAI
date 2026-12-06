import type { LumaEvent } from "@/lib/luma/mcp";
import type { NormalizedEvent } from "./types";
import fixture from "../../../data/fixtures/luma-sf.json";

// Shape of an entry returned by Luma's `search_events` (only the fields we use).
export type LumaSearchEntry = {
  api_id: string;
  name: string;
  url: string;
  start_at: string;
  end_at?: string | null;
  timezone?: string | null;
  cover_url?: string | null;
  geo_address_info?: {
    mode?: "shown" | "obfuscated";
    address?: string;
    sublocality?: string | null;
  } | null;
  ticket_info?: {
    is_free?: boolean;
    is_sold_out?: boolean;
    price?: { cents: number } | null;
  } | null;
};

export function normalizeLumaEntry(entry: LumaSearchEntry, tags: string[] = []): NormalizedEvent {
  const geo = entry.geo_address_info;
  const ticket = entry.ticket_info;
  return {
    source: "luma",
    externalId: `luma:${entry.api_id}`,
    title: entry.name,
    url: entry.url,
    startAt: entry.start_at,
    endAt: entry.end_at ?? null,
    timezone: entry.timezone ?? null,
    // Hosts can hide the exact address until you register; fall back to the neighborhood.
    venue: geo?.mode === "shown" ? (geo.address ?? null) : null,
    neighborhood: geo?.sublocality ?? null,
    priceCents: ticket?.is_free ? 0 : (ticket?.price?.cents ?? null),
    soldOut: Boolean(ticket?.is_sold_out),
    coverUrl: entry.cover_url ?? null,
    tags,
  };
}

// An event from the live Luma MCP `search_events` tool (src/lib/luma/mcp.ts), whose address
// fields differ from the older captured shape above.
export function normalizeLumaSearchEvent(event: LumaEvent, tags: string[] = []): NormalizedEvent {
  const geo = event.geo_address_info;
  const ticket = event.ticket_info;
  return {
    source: "luma",
    externalId: `luma:${event.api_id}`,
    title: event.name,
    url: event.url,
    startAt: event.start_at,
    endAt: event.end_at ?? null,
    timezone: event.timezone ?? null,
    venue: geo?.full_address ?? geo?.short_address ?? null,
    neighborhood: geo?.sublocality ?? null,
    priceCents: ticket?.is_free ? 0 : (ticket?.price?.cents ?? null),
    soldOut: Boolean(ticket?.is_sold_out),
    coverUrl: event.cover_url ?? null,
    tags,
  };
}

// Real San Francisco results captured from Luma search on 2026-12-05, so the demo
// never depends on live Luma access. See data/fixtures/README.md.
export function lumaFixtureEvents(): NormalizedEvent[] {
  return fixture.events as NormalizedEvent[];
}
