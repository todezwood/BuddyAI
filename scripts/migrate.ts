import { findMissingSchema, runMigrations } from "../src/lib/db";

// Runs from `npm run db:migrate` (before `npm run dev:next`, and from `npm run deploy` against the
// production database), never on production start. Exits non-zero when the database can't be
// migrated or still lacks a table or column that schema.ts expects.
async function main() {
  // Without DATABASE_URL this would quietly migrate a local PGlite directory instead. The deploy
  // script sets REQUIRE_DATABASE_URL so a failed secret read can't "succeed" against .pglite;
  // Cloud Run sets K_SERVICE.
  if ((process.env.REQUIRE_DATABASE_URL || process.env.K_SERVICE) && !process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set, so there is no production database to migrate.");
  }
  await runMigrations();
  const missing = await findMissingSchema();
  if (missing.length) {
    // Migrating again can't help: the migrations that create these are already recorded as applied.
    const fix =
      "Run the statements that create them, from the drizzle/*.sql migration that adds each one, on this database " +
      "(Supabase: the SQL editor), then run `npm run db:migrate` again until it ends with \"schema matches\".";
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
