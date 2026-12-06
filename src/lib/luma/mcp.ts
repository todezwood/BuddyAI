import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { Db } from "@/lib/db";
import { log } from "@/lib/log";
import { LUMA_MCP_URL, LumaReconnectNeeded, refreshLumaTokens } from "./oauth";
import { getLumaConnection, updateLumaTokens } from "./store";

// Luma's MCP server also has write tools (create events, invite guests, email blasts). Buddy
// only ever calls the read-only search below; there is deliberately no way to call any other
// tool by name from outside this file.
const SEARCH_TOOL = "search_events";

export class LumaNotConnected extends Error {
  constructor() {
    super("Luma isn't connected.");
    this.name = "LumaNotConnected";
  }
}

const EXPIRY_MARGIN_MS = 60_000;

// Luma rotates refresh tokens, so two searches refreshing at once would race on the same
// token. Concurrent callers for one user share a single refresh instead.
const refreshing = new Map<string, Promise<string>>();

function refreshFor(db: Db, userId: string, refreshToken: string) {
  let pending = refreshing.get(userId);
  if (!pending) {
    pending = (async () => {
      const tokens = await refreshLumaTokens(refreshToken);
      await updateLumaTokens(db, userId, tokens);
      log("luma", "refreshed token", { user: userId });
      return tokens.accessToken;
    })().finally(() => refreshing.delete(userId));
    refreshing.set(userId, pending);
  }
  return pending;
}

async function accessTokenFor(db: Db, userId: string, { forceRefresh = false } = {}) {
  const conn = await getLumaConnection(db, userId);
  if (!conn) throw new LumaNotConnected();
  const expired = conn.expiresAt !== null && conn.expiresAt.getTime() - EXPIRY_MARGIN_MS < Date.now();
  if (!expired && !forceRefresh) return conn.accessToken;
  if (!conn.refreshToken) throw new LumaReconnectNeeded();
  return refreshFor(db, userId, conn.refreshToken);
}

// The MCP SDK waits 60s per request by default, and a call can connect, retry with a refreshed
// token and connect again. A search a person is waiting on shouldn't take minutes.
const LUMA_TIMEOUT_MS = 20_000;

// The SDK's timeout covers single requests only. Connecting also sends a notification after the
// handshake with no timeout of its own, so connecting as a whole gets this deadline.
function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  // After the deadline, `work` may still fail on its own; the race has already settled by then.
  work.catch(() => undefined);
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

async function withLuma<T>(accessToken: string, run: (client: Client) => Promise<T>) {
  const client = new Client({ name: "buddy", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(LUMA_MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  try {
    await withDeadline(
      client.connect(transport, { timeout: LUMA_TIMEOUT_MS }),
      LUMA_TIMEOUT_MS,
      `Luma didn't connect within ${LUMA_TIMEOUT_MS / 1000}s`,
    );
    return await run(client);
  } finally {
    // Also on a failed or late connect, so nothing is left open.
    await client.close().catch(() => undefined);
  }
}

// Retries once with a refreshed token if Luma rejects the current one early.
async function callLuma<T>(db: Db, userId: string, run: (client: Client) => Promise<T>) {
  try {
    return await withLuma(await accessTokenFor(db, userId), run);
  } catch (error) {
    if (!(error instanceof StreamableHTTPError && error.code === 401)) throw error;
    return await withLuma(await accessTokenFor(db, userId, { forceRefresh: true }), run);
  }
}

// For checking what the connected account can see; never handed to an agent.
export async function listLumaTools(db: Db, userId: string) {
  const { tools } = await callLuma(db, userId, (client) => client.listTools());
  return tools.map((tool) => ({ name: tool.name, inputSchema: tool.inputSchema }));
}

export const LumaSearchArgs = z.object({
  query: z.string().trim().min(1).max(200),
  location: z.string().trim().min(1).max(200).optional(),
  after: z.iso.datetime({ offset: true }).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
});
export type LumaSearchArgs = z.infer<typeof LumaSearchArgs>;

const LumaEvent = z.object({
  api_id: z.string(),
  name: z.string(),
  url: z.string(),
  start_at: z.string(),
  end_at: z.string().nullish(),
  timezone: z.string().nullish(),
  cover_url: z.string().nullish(),
  geo_address_info: z
    .object({
      short_address: z.string().nullish(),
      full_address: z.string().nullish(),
      sublocality: z.string().nullish(),
      city_state: z.string().nullish(),
    })
    .nullish(),
  guest_count: z.number().nullish(),
  ticket_info: z
    .object({
      is_free: z.boolean().nullish(),
      is_sold_out: z.boolean().nullish(),
      price: z.object({ cents: z.number() }).nullish(),
    })
    .nullish(),
});
export type LumaEvent = z.infer<typeof LumaEvent>;

const SearchResult = z.object({
  resolved_location: z.object({ formatted_address: z.string().nullish() }).nullish(),
  entries: z.array(z.unknown()),
});

// The tool answers with structured content or a JSON text block; accept either.
export function parseSearchResult(result: Awaited<ReturnType<Client["callTool"]>>) {
  if (result.isError) {
    const text = Array.isArray(result.content)
      ? result.content.map((part) => (part.type === "text" ? part.text : "")).join(" ")
      : "";
    throw new Error(`Luma search failed: ${text.slice(0, 300)}`);
  }
  let raw: unknown = result.structuredContent;
  if (!raw && Array.isArray(result.content)) {
    const text = result.content.find((part) => part.type === "text");
    if (text && text.type === "text") raw = JSON.parse(text.text);
  }
  const parsed = SearchResult.parse(raw);
  // Skip any entry that doesn't have the basics rather than failing the whole search.
  const events = parsed.entries.flatMap((entry) => {
    const event = LumaEvent.safeParse(entry);
    return event.success ? [event.data] : [];
  });
  return { resolvedLocation: parsed.resolved_location?.formatted_address ?? null, events };
}

export async function searchLumaEvents(db: Db, userId: string, args: LumaSearchArgs) {
  const clean = LumaSearchArgs.parse(args);
  const result = await callLuma(db, userId, (client) =>
    client.callTool({ name: SEARCH_TOOL, arguments: clean }, undefined, { timeout: LUMA_TIMEOUT_MS }),
  );
  const found = parseSearchResult(result);
  log("luma", "search", { user: userId, query: clean.query, location: clean.location, results: found.events.length });
  return found;
}
