import type { MusicEvent } from "./types";
import { localToUtcIso } from "./time";

// Resident Advisor has no official API. ra.co's own site reads this GraphQL endpoint,
// which robots.txt does not disallow. RA's terms (4.4) forbid automated access without
// written permission: the user accepted that risk for the hackathon demo only. Ask RA
// for permission or a partner feed before any real launch.
//
// Rules: identify honestly (never a browser user-agent), no proxies or scraping
// services, one listings pull per city per day (see ingest), and on a block we stop and
// keep the last cached results instead of retrying.
const RA_GRAPHQL = "https://ra.co/graphql";
export const BUDDY_USER_AGENT = "BuddyBot/0.1 (+https://github.com/todezwood/BuddyAI)";

// Verified with areas(searchTerm: "San Francisco") on 2026-12-05.
export const RA_AREAS: Record<string, { id: number; timeZone: string }> = {
  "san francisco": { id: 218, timeZone: "America/Los_Angeles" },
  oakland: { id: 218, timeZone: "America/Los_Angeles" },
};

export function raAreaForCity(city: string) {
  const key = city.split(",")[0].trim().toLowerCase();
  return RA_AREAS[key] ?? null;
}

export class RaBlockedError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "RaBlockedError";
  }
}

export type RaListing = {
  listingDate: string;
  event: {
    id: string;
    title: string;
    date: string;
    startTime: string | null;
    endTime: string | null;
    contentUrl: string;
    isTicketed?: boolean | null;
    cost?: string | null;
    attending?: number | null;
    venue?: { id?: string; name?: string | null; address?: string | null; area?: { name: string } | null } | null;
    artists?: { id?: string; name: string; urlSafeName?: string }[] | null;
    genres?: { name: string }[] | null;
    images?: { filename: string }[] | null;
  };
};

const LISTINGS_QUERY = `query($filters: FilterInputDtoInput, $page: Int, $pageSize: Int) {
  eventListings(filters: $filters, pageSize: $pageSize, page: $page) {
    data { listingDate event { id title date startTime endTime contentUrl isTicketed cost attending
      venue { id name address area { name } } artists { id name urlSafeName } genres { name } images { filename } } }
    totalResults
  }
}`;

type FetchLike = typeof fetch;

async function raQuery<T>(query: string, variables: Record<string, unknown>, fetchImpl: FetchLike): Promise<T> {
  const res = await fetchImpl(RA_GRAPHQL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": BUDDY_USER_AGENT },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 403 || res.status === 429 || res.status === 503) {
    throw new RaBlockedError(res.status, `RA refused the request (HTTP ${res.status})`);
  }
  // A bot challenge comes back as HTML; treat it as a block, never try to get around it.
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new RaBlockedError(res.status, "RA returned a non-JSON response (likely a bot challenge)");
  }
  if (!res.ok) throw new Error(`RA GraphQL failed: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (body.errors?.length) throw new Error(`RA GraphQL error: ${body.errors[0].message}`);
  if (!body.data) throw new Error("RA GraphQL returned no data");
  return body.data;
}

const PAGE_SIZE = 50;

export async function fetchRaListings({
  areaId,
  from,
  to,
  maxPages = 6,
  pauseMs = 1000,
  fetchImpl = fetch,
}: {
  areaId: number;
  from: Date;
  to: Date;
  maxPages?: number;
  pauseMs?: number;
  fetchImpl?: FetchLike;
}): Promise<RaListing[]> {
  const byId = new Map<string, RaListing>();
  for (let page = 1; page <= maxPages; page++) {
    const data = await raQuery<{ eventListings: { data: RaListing[]; totalResults: number } }>(
      LISTINGS_QUERY,
      {
        filters: { areas: { eq: areaId }, listingDate: { gte: from.toISOString(), lte: to.toISOString() } },
        pageSize: PAGE_SIZE,
        page,
      },
      fetchImpl,
    );
    // Multi-day events are listed once per day; keep the first listing.
    for (const listing of data.eventListings.data) {
      if (!byId.has(listing.event.id)) byId.set(listing.event.id, listing);
    }
    if (page * PAGE_SIZE >= data.eventListings.totalResults) break;
    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return [...byId.values()];
}

// RA's cost is free text: "", "0", "15.00", "$18", "$13.00 - 25.00". Use the lowest price.
export function parseCostCents(cost: string | null | undefined): number | null {
  if (!cost) return null;
  if (/free/i.test(cost)) return 0;
  const first = /\d+(?:\.\d+)?/.exec(cost);
  return first ? Math.round(Number(first[0]) * 100) : null;
}

export function normalizeRaListing(
  listing: RaListing,
  timeZone = "America/Los_Angeles",
): MusicEvent {
  const e = listing.event;
  return {
    source: "resident_advisor",
    externalId: `ra:${e.id}`,
    title: e.title,
    url: `https://ra.co${e.contentUrl}`,
    startAt: localToUtcIso(e.startTime ?? e.date, timeZone),
    endAt: e.endTime ? localToUtcIso(e.endTime, timeZone) : null,
    timezone: timeZone,
    venue: e.venue?.name ?? null,
    neighborhood: null,
    priceCents: parseCostCents(e.cost),
    soldOut: false,
    coverUrl: e.images?.[0]?.filename ?? null,
    tags: ["music", "nightlife", ...(e.genres ?? []).map((g) => g.name.toLowerCase())],
    lineup: (e.artists ?? []).map((a) => a.name),
  };
}
