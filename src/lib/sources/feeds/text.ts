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
  const amounts = [...value.matchAll(/\$\s*(\d+(?:\.\d{1,2})?)/g)].map((m) => Number(m[1]));
  return amounts.length ? Math.round(Math.min(...amounts) * 100) : null;
}

// Search words for a Source's own labels ("Hands-on Horticulture", "nba"), plus the interest
// category they belong to, so a search for "food" or "sports" finds them.
const CATEGORY_HINTS: [RegExp, string[]][] = [
  [/culinar|food|dining|restaurant|cook|market/i, ["food"]],
  [/wine|beer|cocktail|drink|brew/i, ["drinks"]],
  [/\bart|exhibit|gallery|museum|craft|theat|dance|comedy|opera|ballet|broadway|literat|poetry/i, ["arts"]],
  [/film|cinema|movie|screening/i, ["film"]],
  [/music|concert|jazz|orchestra|symphony/i, ["music"]],
  [/talk|lecture|class|workshop|learn|academ|research|symposium|seminar|book|author|horticult/i, ["learning"]],
  [/fitness|yoga|wellbeing|wellness|pilates|\brunning\b|run club|workout|zumba/i, ["fitness"]],
  [/garden|nature|outdoor|hike|park|walk/i, ["outdoors"]],
  [/family|community|celebrat|festival|holiday|hanukkah|christmas/i, ["community"]],
  [/sport|nba|nfl|mlb|nhl|mls|wnba|ncaa|basketball|baseball|football|hockey|soccer/i, ["sports"]],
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
