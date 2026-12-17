import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { databaseUrl, getDb, onServerlessHost } from "@/lib/db";
import { ensureSeeded } from "@/lib/services/seed";

/**
 * DEMO SIGN-IN (not real per-person authentication).
 *
 * Supabase Auth isn't built yet, so people "sign in" by picking one of the demo
 * travellers. The choice is kept in a signed cookie and every database request runs
 * as that user under row-level security.
 *
 * Modes:
 * - "local":    local development (no hosted database). No password.
 * - "password": TRIPPY_ACCESS_PASSWORD is set. Everyone first enters that one shared
 *               password, then picks a traveller. This is how a hosted copy is protected.
 * - "off":      a hosted database or serverless host without TRIPPY_ACCESS_PASSWORD.
 *               Sign-in is refused, so a public web address never opens the trips to anyone.
 */
export const COOKIE = "trippy_session";

export type SignInMode = "local" | "password" | "off";

function accessPassword(): string | undefined {
  return process.env.TRIPPY_ACCESS_PASSWORD || undefined;
}

export function signInMode(): SignInMode {
  if (accessPassword()) return "password";
  if (databaseUrl() || onServerlessHost()) return "off";
  return "local";
}

export function localAuthEnabled() {
  return signInMode() !== "off";
}

const DEV_SECRET = "trippy-local-development-secret-not-for-production";

/**
 * Cookie signing key. Uses LOCAL_AUTH_SECRET when set; otherwise, on a host, the database
 * connection string (already a secret). The access password is mixed in, so changing the
 * password signs everyone out.
 */
function key(): Buffer {
  const explicit = process.env.LOCAL_AUTH_SECRET;
  const base = explicit && explicit.length >= 16 ? explicit : databaseUrl() ?? DEV_SECRET;
  return createHash("sha256").update(`trippy-session-v2\0${base}\0${accessPassword() ?? ""}`).digest();
}

export function sign(userId: string): string {
  const mac = createHmac("sha256", key()).update(userId).digest("base64url");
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

/** True when no password is needed, or the given one matches TRIPPY_ACCESS_PASSWORD. */
export function checkAccessPassword(given: string | undefined): boolean {
  const expected = accessPassword();
  if (!expected) return true;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(given ?? "").digest();
  return timingSafeEqual(a, b);
}

export interface SessionUser {
  id: string;
  displayName: string;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  if (!localAuthEnabled()) return null;
  const store = await cookies();
  const id = verify(store.get(COOKIE)?.value);
  if (!id) return null;
  await ensureSeeded(getDb());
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
