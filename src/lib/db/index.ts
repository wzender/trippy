import path from "node:path";
import { ConfigError, databaseUrl, onServerlessHost } from "./config";
import { PGliteDatabase } from "./pglite";
import { PostgresDatabase } from "./postgres";
import type { Database } from "./types";

export type { Database, Sql } from "./types";
export { DbError } from "./types";
export { ConfigError, databaseUrl, listenDatabaseUrl, onServerlessHost } from "./config";

const globalForDb = globalThis as unknown as { __trippyDb?: Database };

/** One database per server process (survives Next.js hot reloads). */
export function getDb(): Database {
  if (!globalForDb.__trippyDb) {
    const url = databaseUrl();
    if (!url && onServerlessHost()) {
      // The local database would live on a temporary disk, separately in every instance,
      // so changes would vanish. Refuse instead of losing people's edits.
      throw new ConfigError("No database is configured. Set DATABASE_URL to a Postgres connection string (see DEPLOY.md).");
    }
    globalForDb.__trippyDb = url
      ? new PostgresDatabase(url)
      : PGliteDatabase.create(process.env.TRIPPY_LOCAL_DATA_DIR ?? path.join(process.cwd(), ".data", "pglite"));
  }
  return globalForDb.__trippyDb;
}
