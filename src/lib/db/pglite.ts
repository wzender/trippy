import { mkdirSync } from "node:fs";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { loadMigrations } from "./migrations";
import { DbError, type Database, type Sql } from "./types";

function wrap(tx: Transaction | PGlite): Sql {
  return {
    async query<T>(text: string, params: unknown[] = []) {
      try {
        const r = await tx.query<T>(text, params);
        return r.rows;
      } catch (e) {
        const err = e as { message?: string; code?: string };
        throw new DbError(err.message ?? String(e), err.code);
      }
    },
  };
}

/**
 * Local Postgres (WASM) for development and tests. Runs the same migrations as
 * Supabase, plus a small stub of Supabase's auth schema.
 */
export class PGliteDatabase implements Database {
  readonly kind = "pglite" as const;
  readonly label: string;
  private ready: Promise<void>;

  private constructor(private db: PGlite, dataDir: string | undefined) {
    this.label = dataDir ? `Local Postgres (PGlite) at ${dataDir}` : "In-memory Postgres (PGlite)";
    this.ready = this.migrate();
  }

  static create(dataDir?: string) {
    // PGlite creates only the last folder of the path; a fresh checkout has no .data folder yet.
    if (dataDir) mkdirSync(path.dirname(dataDir), { recursive: true });
    return new PGliteDatabase(dataDir ? new PGlite(dataDir) : new PGlite(), dataDir);
  }

  private async migrate() {
    await this.db.exec(`create table if not exists public._migrations (name text primary key, applied_at timestamptz default now())`);
    const done = new Set((await this.db.query<{ name: string }>(`select name from public._migrations`)).rows.map((r) => r.name));
    for (const m of loadMigrations(true)) {
      if (done.has(m.name)) continue;
      await this.db.transaction(async (tx) => {
        await tx.exec(m.sql);
        await tx.query(`insert into public._migrations (name) values ($1)`, [m.name]);
      });
    }
  }

  async asUser<T>(userId: string, fn: (sql: Sql) => Promise<T>): Promise<T> {
    await this.ready;
    return this.db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
      await tx.query(`set local role authenticated`);
      return fn(wrap(tx));
    });
  }

  async asService<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    await this.ready;
    return this.db.transaction(async (tx) => fn(wrap(tx)));
  }

  async close() {
    await this.ready.catch(() => undefined);
    await this.db.close();
  }
}
