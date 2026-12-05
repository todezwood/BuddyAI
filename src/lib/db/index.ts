import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzlePglite<typeof schema>>;

const MIGRATIONS = { migrationsFolder: "drizzle" };

// DATABASE_URL in production (Replit Postgres) and under `npm run dev`, where pglite-server
// owns the local .pglite directory and speaks the Postgres protocol. Scripts and tests
// without DATABASE_URL open PGlite directly.
function createDb(): Db {
  if (process.env.DATABASE_URL) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    });
    return drizzlePg(pool, { schema }) as unknown as Db;
  }
  const client = new PGlite(process.env.PGLITE_DIR ?? ".pglite");
  return drizzlePglite(client, { schema });
}

// One instance per thread. Next loads this module once per route bundle, and two PGlite
// instances on one directory read stale data and corrupt it. `next dev` also renders on more
// than one thread, which no in-memory cache can span; that's why `npm run dev` puts
// pglite-server in front of .pglite instead of opening it here.
const globalForDb = globalThis as unknown as { buddyDb?: Db };
function getDb(): Db {
  return (globalForDb.buddyDb ??= createDb());
}

// Connects on first use, so importing this module (as `next build` does in several workers
// at once) never opens a database.
export const db: Db = new Proxy({} as Db, {
  get(_, prop) {
    const real = getDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export async function runMigrations() {
  const target = getDb();
  if (process.env.DATABASE_URL) {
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
