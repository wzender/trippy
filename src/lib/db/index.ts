import path from "node:path";
import { PGliteDatabase } from "./pglite";
import { PostgresDatabase } from "./postgres";
import type { Database } from "./types";

export type { Database, Sql } from "./types";
export { DbError } from "./types";

const globalForDb = globalThis as unknown as { __trippyDb?: Database };

/** One database per server process (survives Next.js hot reloads). */
export function getDb(): Database {
  if (!globalForDb.__trippyDb) {
    const url = process.env.SUPABASE_DB_URL;
    globalForDb.__trippyDb = url
      ? new PostgresDatabase(url)
      : PGliteDatabase.create(process.env.TRIPPY_LOCAL_DATA_DIR ?? path.join(process.cwd(), ".data", "pglite"));
  }
  return globalForDb.__trippyDb;
}
