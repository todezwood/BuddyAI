import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzlePglite<typeof schema>>;

const MIGRATIONS = { migrationsFolder: "drizzle" };

// DATABASE_URL (Replit Postgres) in production; an embedded PGlite file locally so no
// database server is needed to develop.
function createDb(): Db {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    return drizzlePg(pool, { schema }) as unknown as Db;
  }
  const client = new PGlite(process.env.PGLITE_DIR ?? ".pglite");
  return drizzlePglite(client, { schema });
}

// One instance per process, always. Next can load this module more than once (per route
// bundle, and on hot reload), and two PGlite instances on the same directory see stale data
// and can corrupt it.
const globalForDb = globalThis as unknown as { buddyDb?: Db };
export const db: Db = (globalForDb.buddyDb ??= createDb());

export async function runMigrations(target: Db = db) {
  if (process.env.DATABASE_URL && target === db) {
    await migratePg(target as unknown as Parameters<typeof migratePg>[0], MIGRATIONS);
  } else {
    await migratePglite(target, MIGRATIONS);
  }
}

// In-memory database for tests.
export async function createTestDb(): Promise<Db> {
  const testDb = drizzlePglite(new PGlite(), { schema });
  await migratePglite(testDb, MIGRATIONS);
  return testDb;
}

export { schema };
