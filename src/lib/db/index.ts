import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { Client, Pool } from "pg";
import { logError } from "@/lib/log";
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
      // Fail a request instead of waiting forever when the database is unreachable or the
      // pool is exhausted.
      connectionTimeoutMillis: 10_000,
    });
    // An idle connection the server dropped (failover, network reset) is reported here. Without a
    // listener, Node treats it as an uncaught error and the whole process exits. The pool has
    // already discarded that connection, so logging is enough.
    pool.on("error", (error) => logError("db", "idle database connection failed", error));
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

// Any number, the same in every process: Autoscale can start several instances at once, and
// each runs prestart's migration. The lock makes them take turns, so none of them fails on a
// table another one is creating.
const MIGRATION_LOCK = 72_014_431;

export async function runMigrations() {
  if (process.env.DATABASE_URL) {
    // The lock belongs to one database session, so the lock, the migration and the unlock all run
    // on this one connection rather than on whichever pool connection is free. If the connection
    // drops, Postgres releases the lock and this migration fails too, so no two run at once.
    const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
    await client.connect();
    try {
      // Nothing here may wait forever. A waiting start gives up on another instance's lock after
      // 2 minutes (and is retried), and no migration statement may run past 5, so a stalled
      // migration fails and lets go of the lock instead of holding up every later start.
      await client.query("set lock_timeout = '2min'");
      await client.query("set statement_timeout = '5min'");
      await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
      try {
        await migratePg(drizzlePg(client), MIGRATIONS);
      } finally {
        await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]);
      }
    } finally {
      await client.end();
    }
  } else {
    await migratePglite(getDb(), MIGRATIONS);
  }
}

// Every table and column schema.ts declares, as the database must have them. Drizzle's migrator
// only compares the newest migration's timestamp with its journal, so it can't tell when a table
// is missing anyway (Replit copying the dev schema onto prod did exactly that once).
export function expectedColumns() {
  return (Object.values(schema) as unknown[])
    .filter((value) => is(value, PgTable))
    .map((table) => {
      const config = getTableConfig(table as PgTable);
      return { table: config.name, columns: config.columns.map((column) => column.name) };
    });
}

// Returns "table" or "table.column" for each one schema.ts expects that the database lacks.
export async function findMissingSchema(target: Db = getDb()) {
  const rows = await target.execute<{ table_name: string; column_name: string }>(
    sql`select table_name, column_name from information_schema.columns where table_schema = current_schema()`,
  );
  const list = Array.isArray(rows) ? rows : (rows as { rows: { table_name: string; column_name: string }[] }).rows;
  const have = new Map<string, Set<string>>();
  for (const row of list) {
    if (!have.has(row.table_name)) have.set(row.table_name, new Set());
    have.get(row.table_name)!.add(row.column_name);
  }
  const missing: string[] = [];
  for (const { table, columns } of expectedColumns()) {
    const found = have.get(table);
    if (!found) {
      missing.push(table);
      continue;
    }
    for (const column of columns) if (!found.has(column)) missing.push(`${table}.${column}`);
  }
  return missing;
}

// In-memory database for tests.
export async function createTestDb(): Promise<Db> {
  const testDb = drizzlePglite(new PGlite(), { schema });
  await migratePglite(testDb, MIGRATIONS);
  return testDb;
}

export { schema };
