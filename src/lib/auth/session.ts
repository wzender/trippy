import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { databaseUrl, getDb, onServerlessHost } from "@/lib/db";
import { DEMO_USERS, ensureSeeded } from "@/lib/services/seed";

/**
 * Who is signed in. The person's user id is kept in a signed, http-only cookie and every
 * database request runs as that user under row-level security.
 *
 * Modes:
 * - "google":   GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. Each person signs in with their
 *               own Google account (src/lib/auth/google.ts). Only the owner (TRIPPY_OWNER_EMAIL),
 *               addresses in TRIPPY_ALLOWED_EMAILS, people who already have an account and people
 *               holding a valid invite link can get in. This is the mode for real use.
 * - "password": TRIPPY_ACCESS_PASSWORD is set and Google isn't. One shared password, then pick a
 *               demo traveller. Kept so a copy keeps working until Google sign-in is set up.
 * - "local":    local development (no hosted database). Pick a demo traveller, no password.
 * - "off":      hosted without either. Sign-in is refused, so a public address never opens the trips.
 */
export const COOKIE = "trippy_session";
export const SESSION_DAYS = 30;

export type SignInMode = "google" | "password" | "local" | "off";

function accessPassword(): string | undefined {
  return process.env.TRIPPY_ACCESS_PASSWORD || undefined;
}

export function googleConfigured(): boolean {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function signInMode(): SignInMode {
  if (googleConfigured()) return "google";
  if (accessPassword()) return "password";
  if (databaseUrl() || onServerlessHost()) return "off";
  return "local";
}

/** The demo-traveller picker (local development and the shared-password mode). */
export function demoPickerEnabled() {
  const m = signInMode();
  return m === "local" || m === "password";
}

const normEmail = (e: string) => e.trim().toLowerCase();

/** The email address of the person who owns this copy of trippy. (Google mode.) */
export function ownerEmail(): string | undefined {
  const e = process.env.TRIPPY_OWNER_EMAIL;
  return e ? normEmail(e) : undefined;
}

/** Addresses that may sign in without an invite link. (Google mode.) */
export function allowedEmails(): Set<string> {
  return new Set((process.env.TRIPPY_ALLOWED_EMAILS ?? "").split(/[,\s;]+/).filter(Boolean).map(normEmail));
}

const DEV_SECRET = "trippy-local-development-secret-not-for-production";

/**
 * Signing key for the session and sign-in cookies. SESSION_SECRET (or the older LOCAL_AUTH_SECRET)
 * when set; otherwise, on a host, the database connection string, which is already a secret.
 * The sign-in mode and its settings are mixed in, so switching modes or changing the shared
 * password signs everyone out.
 */
function key(purpose: string): Buffer {
  const explicit = process.env.SESSION_SECRET || process.env.LOCAL_AUTH_SECRET;
  const base = explicit && explicit.length >= 16 ? explicit : databaseUrl() ?? DEV_SECRET;
  const mode = signInMode();
  const modeSalt = mode === "password" ? accessPassword() : mode === "google" ? process.env.GOOGLE_CLIENT_ID : "";
  return createHash("sha256").update(`trippy-${purpose}-v3\0${base}\0${mode}\0${modeSalt ?? ""}`).digest();
}

export function mac(purpose: string, value: string): string {
  return createHmac("sha256", key(purpose)).update(value).digest("base64url");
}

function macMatches(purpose: string, value: string, given: string): boolean {
  const a = Buffer.from(mac(purpose, value));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** `<userId>.<expiry in unix seconds>.<signature>` */
export function sign(userId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + SESSION_DAYS * 86400;
  return `${userId}.${exp}.${mac("session", `${userId}.${exp}`)}`;
}

export function verify(value: string | undefined, now = Date.now()): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!/^[0-9a-f-]{36}$/.test(userId) || !/^\d{1,12}$/.test(exp)) return null;
  if (!macMatches("session", `${userId}.${exp}`, sig)) return null;
  if (Number(exp) * 1000 < now) return null;
  return userId;
}

/** Signs a small JSON value (the sign-in round trip through Google). */
export function sealJson(purpose: string, data: unknown): string {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${body}.${mac(purpose, body)}`;
}

export function openJson<T>(purpose: string, value: string | undefined): T | null {
  if (!value) return null;
  const i = value.lastIndexOf(".");
  if (i < 0) return null;
  const body = value.slice(0, i);
  if (!macMatches(purpose, body, value.slice(i + 1))) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function sessionCookieOptions() {
  return { httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production", maxAge: SESSION_DAYS * 86400 };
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
  email: string | null;
  /** May run the outside-service checks and reset the demo trip. */
  isAdmin: boolean;
}

export function isAdminUser(user: { id: string; email: string | null }): boolean {
  const mode = signInMode();
  if (mode === "local") return true;
  if (mode === "password") return user.id === DEMO_USERS[0].id;
  if (mode === "google") return !!user.email && normEmail(user.email) === ownerEmail();
  return false;
}

export async function loadUser(id: string): Promise<SessionUser | null> {
  await ensureSeeded(getDb());
  const rows = await getDb().asService((sql) =>
    sql.query<{ id: string; display_name: string; email: string | null }>(
      `select p.id, p.display_name, u.email from public.profiles p join auth.users u on u.id = p.id where p.id = $1`, [id]));
  const r = rows[0];
  if (!r) return null;
  const user = { id: r.id, displayName: r.display_name, email: r.email };
  return { ...user, isAdmin: isAdminUser(user) };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  if (signInMode() === "off") return null;
  const store = await cookies();
  const id = verify(store.get(COOKIE)?.value);
  return id ? loadUser(id) : null;
}

/** The demo travellers to pick from (local development and shared-password mode only). */
export async function listLocalUsers() {
  await ensureSeeded(getDb());
  return getDb().asService((sql) =>
    sql.query<{ id: string; display_name: string; email: string }>(
      `select p.id, p.display_name, u.email from public.profiles p join auth.users u on u.id = p.id
       where u.email like '%@trippy.local' order by u.created_at`));
}
