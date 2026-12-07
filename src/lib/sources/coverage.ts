import { CATEGORIES } from "@/lib/profile/schemas";
import { coversCity, SOURCES } from "./registry";
import type { Category, SourceDefinition } from "./types";

// How much of what people are into Buddy can actually find, as a number that goes up as
// Sources are added. "other" isn't a real category, so it isn't counted.
export const CATEGORY_LIST: Category[] = CATEGORIES.filter((c) => c !== "other");

export type CoverageRow = { category: Category; full: string[]; partial: string[] };

// For each category, the discovery Sources that cover it in a city. `isWorking` says whether a
// Source works at all right now (Ticketmaster is off without its key); unknown means yes.
export function coverageMatrix(
  city: string,
  { sources = SOURCES, isWorking = () => true }: { sources?: SourceDefinition[]; isWorking?: (s: SourceDefinition) => boolean } = {},
): CoverageRow[] {
  const live = sources.filter((s) => s.roles.includes("discovery") && coversCity(s, city) && isWorking(s));
  return CATEGORY_LIST.map((category) => ({
    category,
    full: live.filter((s) => s.categories[category] === "full").map((s) => s.name),
    partial: live.filter((s) => s.categories[category] === "partial").map((s) => s.name),
  }));
}

export function coverageSummary(rows: CoverageRow[]) {
  return {
    total: rows.length,
    covered: rows.filter((r) => r.full.length).length,
    touched: rows.filter((r) => r.full.length || r.partial.length).length,
  };
}

const WEIGHT = { high: 3, medium: 2, low: 1 } as const;

// The share of people's stated interests (weighted by level) in a fully covered category.
export function interestCoverage(
  interests: { category: Category | "other"; level?: keyof typeof WEIGHT }[],
  rows: CoverageRow[],
) {
  const covered = new Set(rows.filter((r) => r.full.length).map((r) => r.category));
  let total = 0;
  let hit = 0;
  for (const i of interests) {
    if (i.category === "other") continue;
    const w = WEIGHT[i.level ?? "medium"] ?? WEIGHT.medium;
    total += w;
    if (covered.has(i.category)) hit += w;
  }
  return total ? hit / total : null;
}
