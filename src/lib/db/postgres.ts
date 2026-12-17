import postgres from "postgres";
import { DbError, type Database, type Sql } from "./types";

/**
 * Supabase (or any Postgres) through a direct connection string.
 *
 * NOT YET TESTED against a live Supabase project: it needs SUPABASE_DB_URL.
 * Migrations are applied with the Supabase CLI (`supabase db push`), not here.
 * Requests run as `authenticated` with the user's id as the JWT subject, so the
 * same row-level security as local development applies.
 */
export class PostgresDatabase implements Database {
  readonly kind = "postgres" as const;
  readonly label = "Supabase Postgres (direct connection)";
  private client: postgres.Sql;

  constructor(url: string) {
    this.client = postgres(url, { prepare: false, max: 5 });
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
    return (await this.client.begin(async (tx) => {
      await tx.unsafe(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: "authenticated" })]);
      await tx.unsafe(`set local role authenticated`);
      return fn(this.wrap(tx));
    })) as T;
  }

  async asService<T>(fn: (sql: Sql) => Promise<T>): Promise<T> {
    return (await this.client.begin(async (tx) => fn(this.wrap(tx)))) as T;
  }

  async close() {
    await this.client.end();
  }
}
