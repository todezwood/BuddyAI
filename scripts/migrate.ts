import { findMissingSchema, runMigrations } from "../src/lib/db";

// Runs before every `npm run start` (prestart) and from `npm run db:migrate`. Exits non-zero, so
// the server never starts, when the database can't be migrated or still lacks a table or column
// that schema.ts expects.
async function main() {
  // In production the app must use the managed Postgres. Without DATABASE_URL it would quietly
  // open a local PGlite directory on the instance's disk, separate per instance.
  if (process.env.REPLIT_DEPLOYMENT && !process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set in this deployment.");
  }
  await runMigrations();
  const missing = await findMissingSchema();
  if (missing.length) {
    throw new Error(
      `The database is missing ${missing.join(", ")} although its migrations are recorded as applied. ` +
        "Run `npm run db:migrate` in the Replit Shell, then Republish.",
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
