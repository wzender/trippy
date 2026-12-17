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

/** True on serverless hosts, where the local disk is temporary and each request may hit a different instance. */
export function onServerlessHost(): boolean {
  return !!(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export class ConfigError extends Error {}
