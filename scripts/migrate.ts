import { findMissingSchema, runMigrations } from "../src/lib/db";

// Runs from `npm run db:migrate` (and before `npm run dev:next`), never on production start: Replit
// copies the development schema to production on publish. Exits non-zero when the database can't
// be migrated or still lacks a table or column that schema.ts expects.
async function main() {
  // In production the app must use the managed Postgres. Without DATABASE_URL it would quietly
  // open a local PGlite directory on the instance's disk, separate per instance.
  if (process.env.REPLIT_DEPLOYMENT && !process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set in this deployment.");
  }
  await runMigrations();
  const missing = await findMissingSchema();
  if (missing.length) {
    // Migrating again can't help: the migrations that create these are already recorded as applied.
    const fix = process.env.REPLIT_DEPLOYMENT
      ? "This is the Production Database, which takes its schema from the Development Database when you Republish. " +
        "In the Replit Shell, run `npm run db:migrate` until it ends with \"schema matches\", then Republish."
      : "Run the statements that create them, from the drizzle/*.sql migration that adds each one, on this database " +
        "(Replit: the Database tool's SQL runner), then run `npm run db:migrate` again until it ends with \"schema matches\".";
    throw new Error(
      `The database is missing ${missing.join(", ")} although its migrations are recorded as applied. ${fix} ` +
        "See README, \"Database is missing a table\".",
    );
  }
  console.log("migrations applied, schema matches");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
