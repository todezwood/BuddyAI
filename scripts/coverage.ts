import { coverageMatrix, coverageSummary, interestCoverage } from "../src/lib/sources/coverage";

// `npm run coverage [city]`: which interest categories Buddy can find things for, and by which
// Sources. With DATABASE_URL set it also reports the share of saved interests that city's Sources
// cover (read-only; every profile is scored against that one city, not its own). Without it, it never opens a database: a local PGlite may be in use by
// `npm run dev`, which must stay its only owner.
async function main() {
  const city = process.argv[2] ?? "San Francisco, CA";
  // Sources that need Buddy's own key count only when that key is set here.
  const keys: Record<string, string> = { ticketmaster: "TICKETMASTER_API_KEY", seatgeek: "SEATGEEK_CLIENT_ID", jambase: "JAMBASE_API_KEY" };
  const off = Object.entries(keys).filter(([, env]) => !process.env[env]).map(([id]) => id);
  const rows = coverageMatrix(city, { isWorking: (s) => !off.includes(s.id) });
  console.log(`Coverage for ${city}${off.length ? ` (off here, no key: ${off.join(", ")})` : ""}\n`);
  for (const r of rows) {
    const full = r.full.length ? r.full.join(", ") : "—";
    const partial = r.partial.length ? `  (partial: ${r.partial.join(", ")})` : "";
    console.log(`${r.full.length ? "✓" : r.partial.length ? "~" : "✗"} ${r.category.padEnd(10)} ${full}${partial}`);
  }
  const s = coverageSummary(rows);
  console.log(`\nFully covered: ${s.covered}/${s.total}. Any source: ${s.touched}/${s.total}.`);

  if (!process.env.DATABASE_URL) {
    console.log("Set DATABASE_URL to also measure users' interests (read-only).");
    return;
  }
  const { db, schema } = await import("../src/lib/db");
  const { normalizeFullProfile } = await import("../src/lib/profile/store");
  const profiles = await db.select({ profile: schema.fullProfiles.profile }).from(schema.fullProfiles);
  const interests = profiles.flatMap((p) => normalizeFullProfile(p.profile).interests ?? []);
  const share = interestCoverage(interests, rows);
  console.log(
    share === null
      ? "No interests saved yet."
      : `Saved interests ${city}'s Sources cover: ${Math.round(share * 100)}% (all ${profiles.length} profiles scored against ${city}, weighted by level).`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
