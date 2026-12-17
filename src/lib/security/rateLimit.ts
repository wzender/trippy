import type { Database } from "@/lib/db";
import { HttpError } from "@/lib/auth/api";

/**
 * Fixed-window rate limits kept in Postgres, so they hold across serverless instances
 * (an in-memory counter would reset on every cold start and differ per instance).
 */
export async function hit(db: Database, key: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; retryAfter: number }> {
  return db.asService(async (sql) => {
    const rows = await sql.query<{ hits: number; retry: number }>(
      `with w as (select to_timestamp(floor(extract(epoch from now()) / $2) * $2) as start)
       insert into public.rate_limits (key, window_start, hits) select $1, w.start, 1 from w
       on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
       returning hits, ceil(extract(epoch from (window_start + make_interval(secs => $2)) - now()))::int as retry`,
      [key, windowSeconds]);
    // Now and then, forget old windows.
    if (Math.random() < 0.02) await sql.query(`delete from public.rate_limits where window_start < now() - interval '2 days'`);
    return { ok: rows[0].hits <= limit, retryAfter: Math.max(1, rows[0].retry) };
  });
}

/** Throws a 429 when the limit is used up. */
export async function enforce(db: Database, key: string, limit: number, windowSeconds: number, message = "Too many tries. Please wait a little and try again.") {
  const r = await hit(db, key, limit, windowSeconds);
  if (!r.ok) throw new RateLimitError(message, r.retryAfter);
}

export class RateLimitError extends HttpError {
  constructor(message: string, retryAfter: number) {
    super(429, message, retryAfter);
  }
}

/** The limits used across the app, in one place. */
export const LIMITS = {
  signInStart: { limit: 30, window: 600 },     // per IP
  password: { limit: 10, window: 900 },        // per IP, shared-password mode
  assistant: { limit: 40, window: 3600 },      // per person
  changes: { limit: 300, window: 600 },        // per person
  invites: { limit: 30, window: 86400 },       // per person
  serviceCheck: { limit: 6, window: 600 },     // per person
  liveStream: { limit: 120, window: 600 },     // per person: reconnects of the live-update stream
} as const;

export async function limit(db: Database, name: keyof typeof LIMITS, who: string) {
  const l = LIMITS[name];
  await enforce(db, `${name}:${who}`, l.limit, l.window);
}

/** The caller's address as the host reports it. */
export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
