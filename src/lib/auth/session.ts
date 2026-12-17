import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "@/lib/db";
import { ensureSeeded } from "@/lib/services/seed";

/**
 * LOCAL DEVELOPMENT SIGN-IN (not real authentication).
 *
 * Phase 1 runs without a Supabase project, so people "sign in" by picking one of
 * the local demo travellers. The choice is kept in a signed cookie and every
 * database request runs as that user under row-level security. Production
 * sign-in is planned through Supabase Auth (see SECURITY.md); this mode is
 * refused when SUPABASE_DB_URL is set.
 */
export const COOKIE = "trippy_session";

function secret() {
  const s = process.env.LOCAL_AUTH_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production" && process.env.SUPABASE_DB_URL) {
    throw new Error("LOCAL_AUTH_SECRET is required");
  }
  return "trippy-local-development-secret-not-for-production";
}

export function sign(userId: string): string {
  const mac = createHmac("sha256", secret()).update(userId).digest("base64url");
  return `${userId}.${mac}`;
}

export function verify(value: string | undefined): string | null {
  if (!value) return null;
  const i = value.lastIndexOf(".");
  if (i < 0) return null;
  const userId = value.slice(0, i);
  const expected = Buffer.from(sign(userId).slice(i + 1));
  const given = Buffer.from(value.slice(i + 1));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return /^[0-9a-f-]{36}$/.test(userId) ? userId : null;
}

export function localAuthEnabled() {
  return !process.env.SUPABASE_DB_URL;
}

export interface SessionUser {
  id: string;
  displayName: string;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  if (!localAuthEnabled()) return null;
  await ensureSeeded(getDb());
  const store = await cookies();
  const id = verify(store.get(COOKIE)?.value);
  if (!id) return null;
  const rows = await getDb().asService((sql) =>
    sql.query<{ id: string; display_name: string }>(`select id, display_name from public.profiles where id = $1`, [id]));
  return rows[0] ? { id: rows[0].id, displayName: rows[0].display_name } : null;
}

export async function listLocalUsers() {
  await ensureSeeded(getDb());
  return getDb().asService((sql) =>
    sql.query<{ id: string; display_name: string; email: string }>(
      `select p.id, p.display_name, u.email from public.profiles p join auth.users u on u.id = p.id order by u.created_at`));
}
