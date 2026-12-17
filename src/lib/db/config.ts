/**
 * Where the app runs and which database it uses.
 *
 * - Local development (default): PGlite, a real Postgres in-process, files in .data/pglite.
 * - Hosted: any Postgres given by a connection string. DATABASE_URL is what Vercel's Neon
 *   integration sets; SUPABASE_DB_URL, POSTGRES_URL and NETLIFY_DATABASE_URL also work.
 */
export function databaseUrl(): string | undefined {
  return (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || process.env.POSTGRES_URL || process.env.NETLIFY_DATABASE_URL || "").trim() || undefined;
}

/**
 * A direct (not pooled) connection string for LISTEN, which a transaction-mode pooler such as
 * PgBouncer can't carry. Vercel's Neon integration sets DATABASE_URL_UNPOOLED; failing that,
 * Neon's pooled host name ("…-pooler.…") becomes the direct one by dropping "-pooler".
 */
export function listenDatabaseUrl(): string | undefined {
  const explicit = (process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || "").trim();
  if (explicit) return explicit;
  const url = databaseUrl();
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.hostname.includes("-pooler.")) {
      u.hostname = u.hostname.replace("-pooler.", ".");
      return u.toString();
    }
    if (u.hostname.includes("pooler.supabase.com") || u.port === "6543") return undefined; // Supabase's pooler: no direct address to derive
  } catch {
    return undefined;
  }
  return url;
}

/** True on serverless hosts, where the local disk is temporary and each request may hit a different instance. */
export function onServerlessHost(): boolean {
  return !!(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export class ConfigError extends Error {}
