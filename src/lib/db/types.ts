/** A minimal SQL surface shared by the local (PGlite) and Supabase (Postgres) adapters. */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Database {
  /** Human-readable label for the settings page. */
  readonly label: string;
  readonly kind: "pglite" | "postgres";
  /**
   * Runs `fn` in one transaction as the given user. Row-level security is
   * enforced: the transaction switches to the `authenticated` role and sets
   * the user's id as the JWT subject, exactly as Supabase does.
   */
  asUser<T>(userId: string, fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** Privileged access for migrations, seeding and sign-in. Bypasses RLS. */
  asService<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  /** Sends a Postgres NOTIFY (hosted databases), delivered to every server that LISTENs. */
  notify?(channel: string, payload: string): Promise<void>;
  close(): Promise<void>;
}

export class DbError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
