// Cleanup for text from outside Sources. Titles and venues reach Buddy (Claude) as data fields,
// so they're decoded, flattened to one line and capped; links must be plain web links.

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }
    return NAMED[code.toLowerCase()] ?? match;
  });
}

// Decoded, tags stripped, one line, at most `max` characters. Empty becomes null.
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = decodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// Only http(s) links are kept: they're rendered as href and img src.
export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

// "Free" -> 0, "$85" / "$20 – $40" -> the lowest dollar amount in cents, anything else -> null.
export function parsePriceCents(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value * 100);
  if (typeof value !== "string") return null;
  if (/^\s*free\b/i.test(value)) return 0;
  const amounts = [...value.matchAll(/\$\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?/g)].map((m) => Number(m[1].replace(/,/g, "") + (m[2] ?? "")));
  return amounts.length ? Math.round(Math.min(...amounts) * 100) : null;
}

// Search words for a Source's own labels ("Hands-on Horticulture", "nba"), plus the interest
// category they belong to, so a search for "food" or "sports" finds them.
// Whole words only: "nfl" must not match "influenza", nor "brew" "Hebrew", nor "park" "Parkinson's".
const CATEGORY_HINTS: [RegExp, string[]][] = [
  [/\b(?:culinary|food|foods|dining|restaurants?|cooking|cook|markets?|farmers)\b/i, ["food"]],
  [/\b(?:wine|wines|beer|beers|cocktails?|drinks?|brew(?:ery|eries|ing|s)?|tasting)\b/i, ["drinks"]],
  [/\b(?:arts?|exhibits?|exhibitions?|gallery|galleries|museums?|crafts?|theat(?:er|re)|dance|comedy|opera|ballet|broadway|literature|poetry|sculpture)\b/i, ["arts"]],
  [/\b(?:films?|cinema|movies?|screenings?)\b/i, ["film"]],
  [/\b(?:music|concerts?|jazz|orchestra|symphony)\b/i, ["music"]],
  [/\b(?:talks?|lectures?|class(?:es)?|workshops?|learning|academia|research|symposium|seminars?|books?|authors?|horticulture)\b/i, ["learning"]],
  [/\b(?:fitness|yoga|wellbeing|wellness|pilates|running|run club|workouts?|zumba)\b/i, ["fitness"]],
  [/\b(?:gardens?|gardening|nature|outdoors?|hikes?|hiking|parks?|walks?)\b/i, ["outdoors"]],
  [/\b(?:family|families|community|celebrations?|festivals?|holiday|holidays|hanukkah|christmas)\b/i, ["community"]],
  [/\b(?:sports?|nba|nfl|mlb|nhl|mls|wnba|ncaa|basketball|baseball|football|hockey|soccer)\b/i, ["sports"]],
];

export function labelTags(labels: unknown[]): string[] {
  const out = new Set<string>();
  for (const label of labels) {
    const text = cleanText(label, 60);
    if (!text) continue;
    out.add(text.toLowerCase().replace(/_/g, " "));
    for (const [pattern, tags] of CATEGORY_HINTS) if (pattern.test(text)) tags.forEach((t) => out.add(t));
  }
  return [...out].slice(0, 20);
}
