import "server-only";
import { logError } from "@/lib/log";
import { adapterCoverage, DISCOVERY_ADAPTERS, type AdapterContext, type DiscoveryAdapter } from "./adapters";
import { CATEGORY_LIST } from "./coverage";
import { preferOtherSources } from "./same-show";
import type { Category, FindQuery, ListingSummary, SourceReport } from "./types";

export const MAX_LISTINGS = 16;
// Generous: Luma's MCP call has its own shorter timeout, and a cold RA/Ticketmaster pull can
// take a while. This only stops one stuck source from holding up the others forever.
const SOURCE_TIMEOUT_MS = 30_000;

export type FindResult = {
  listings: ListingSummary[];
  reports: SourceReport[];
  // Categories asked for that no Source can search yet.
  gaps: Category[];
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Which adapters a query goes to: artist matching only goes to music; a category filter picks
// adapters covering at least one of those categories; no filter means all of them.
export function pickAdapters(query: FindQuery, adapters: DiscoveryAdapter[]) {
  if (query.byMyArtists) return adapters.filter((a) => adapterCoverage(a).music);
  if (!query.categories?.length) return adapters;
  return adapters.filter((a) => {
    const covers = adapterCoverage(a);
    return query.categories!.some((c) => covers[c]);
  });
}

export function coverageGaps(categories: Category[] | undefined, adapters: DiscoveryAdapter[]): Category[] {
  if (!categories?.length) return [];
  return categories.filter((c) => CATEGORY_LIST.includes(c) && !adapters.some((a) => adapterCoverage(a)[c]));
}

// Take from each source in turn so one busy source can't crowd out the rest.
function interleave(lists: ListingSummary[][], max: number) {
  const out: ListingSummary[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < max && lists.some((l) => i < l.length); i++) {
    for (const list of lists) {
      const item = list[i];
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= max) break;
    }
  }
  return out;
}

// One search across every discovery Source that fits the query. Each Source fails on its own:
// an error or timeout becomes a report for that Source, and the others still answer.
export async function findListings(
  ctx: AdapterContext,
  query: FindQuery,
  { adapters = DISCOVERY_ADAPTERS, timeoutMs = SOURCE_TIMEOUT_MS }: { adapters?: DiscoveryAdapter[]; timeoutMs?: number } = {},
): Promise<FindResult> {
  const picked = pickAdapters(query, adapters);
  const results = await Promise.all(
    picked.map(async (adapter) => {
      try {
        return await withTimeout(adapter.run(query, ctx), timeoutMs);
      } catch (error) {
        logError("sources", "search failed", error, { user: ctx.user.id, adapter: adapter.id });
        return {
          listings: [],
          reports: adapter.sources.map((source): SourceReport => ({ source, status: "error", note: "Couldn't search it just now." })),
        };
      }
    }),
  );
  return {
    listings: interleave(preferOtherSources(results.map((r) => r.listings)), MAX_LISTINGS).map((l) => {
      const listing = { ...l };
      delete listing.show;
      return listing;
    }),
    reports: results.flatMap((r) => r.reports),
    gaps: coverageGaps(query.categories, adapters),
  };
}
