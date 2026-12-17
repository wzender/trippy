import postgres from "postgres";
import { loadMigrations } from "./migrations";
import { DbError, type Database, type Sql } from "./types";

/** Any id; only has to be the same for every instance, so migrations never run twice at once. */
const MIGRATION_LOCK = 724_031_001;

function describe(url: string): string {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {}
  if (host.includes("neon.tech")) return "Neon Postgres";
  if (host.includes("supabase")) return "Supabase Postgres";
  return "Postgres";
}

/**
 * A hosted Postgres through a connection string (Neon, Supabase or any Postgres).
 *
 * On first use it applies the migrations in supabase/ itself, under an advisory lock so that
 * several serverless instances starting together don't collide. On a plain Postgres (Neon) it
 * first runs the small auth stub that PGlite uses; on Supabase, which has the real auth schema,
 * it skips the stub.
 *
 * Requests run as `authenticated` with the user's id as the JWT subject, so the same row-level
 * security as local development applies. `prepare: false` keeps it compatible with
 * transaction-mode connection poolers (Neon's pooled URL, Supabase's port 6543).
 */
export class PostgresDatabase implements Database {
  readonly kind = "postgres" as const;
  readonly label: string;
  private client: postgres.Sql;
  private ready: Promise<void>;

  constructor(url: string) {
    this.label = describe(url);
    this.client = postgres(url, {
      prepare: false,
      max: 3,
      idle_timeout: 20,
      connect_timeout: 15,
      onnotice: () => {},
      types: {
        // The app passes JSON values already stringified, as PGlite expects. postgres.js would
        // stringify them again and store a JSON string instead of an object, so pass strings through.
        json: {
          to: 114,
          from: [114, 3802],
          serialize: (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x)),
          parse: (x: string) => JSON.parse(x),
        },
      },
    });
    this.ready = this.migrate();
    // Don't leave an unhandled rejection behind; the next request awaits `ready` and sees the error.
    this.ready.catch(() => undefined);
  }

  private async migrate() {
    await this.client.begin(async (tx) => {
      await tx.unsafe(`select pg_advisory_xact_lock(${MIGRATION_LOCK})`);
      await tx.unsafe(`create table if not exists public._migrations (name text primary key, applied_at timestamptz default now())`);
      const done = new Set((await tx.unsafe<{ name: string }[]>(`select name from public._migrations`)).map((r) => r.name));
      const [{ supabase }] = await tx.unsafe<{ supabase: boolean }[]>(
        `select exists (select 1 from pg_roles where rolname = 'supabase_admin') as supabase`);
      for (const m of loadMigrations(!supabase)) {
        if (done.has(m.name)) continue;
        await tx.unsafe(m.sql);
        await tx.unsafe(`insert into public._migrations (name) values ($1)`, [m.name]);
      }
    });
  }

  private wrap(tx: postgres.TransactionSql): Sql {
    return {
      async query<T>(text: string, params: unknown[] = []) {
        try {
          return (await tx.unsafe(text, params as postgres.ParameterOrJSON<never>[])) as unknown as T[];
        } catch (e) {
          const err = e as { message?: string; code?: string };
          throw new DbError(err.message ?? String(e), err.code);
        }
      },
    };
  }

  async asUser<T>(userId: string, fn: (sql: Sql) => Promise<T>): Promise<T> {
    await this.ready;
    return (await this.client.begin(async (tx) => {
      await tx.unsafe(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
      await tx.unsafe(`set local role authenticated`);
      return fn(this.wrap(tx));
    })) as T;
  }

  async asService<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    await this.ready;
    return (await this.client.begin(async (tx) => fn(this.wrap(tx)))) as T;
  }

  async notify(channel: string, payload: string) {
    await this.ready;
    await this.client.unsafe(`select pg_notify($1, $2)`, [channel, payload]);
  }

  async close() {
    await this.ready.catch(() => undefined);
    await this.client.end();
  }
}
