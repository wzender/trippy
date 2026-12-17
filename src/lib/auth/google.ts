import { createHash, randomBytes } from "node:crypto";

/**
 * Sign in with Google (OpenID Connect, authorization-code flow with PKCE).
 *
 * The browser goes to Google, Google sends it back to /api/auth/google/callback with a one-time
 * code, and the server swaps that code for the person's ID token directly with Google, using the
 * client secret. Because the token comes straight from Google's token endpoint over TLS, its
 * claims are checked (issuer, audience, expiry, nonce, verified email) instead of its signature,
 * as OpenID Connect Core 3.1.3.7 allows for this flow.
 *
 * Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from a Google Cloud "OAuth client ID" of type
 * "Web application" whose authorised redirect URI is <site address>/api/auth/google/callback.
 */

export const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The address Google sends people back to. TRIPPY_APP_URL wins over the request's own address. */
export function redirectUri(requestUrl: string): string {
  const base = process.env.TRIPPY_APP_URL?.replace(/\/+$/, "") || new URL(requestUrl).origin;
  return `${base}/api/auth/google/callback`;
}

/** What the browser carries (signed) through the round trip to Google. */
export interface PendingSignIn {
  state: string;
  verifier: string;
  nonce: string;
  next: string;
  /** Unix seconds. */
  exp: number;
}

const rand = () => randomBytes(32).toString("base64url");

export function newPendingSignIn(next: string, now = Date.now()): PendingSignIn {
  return { state: rand(), verifier: rand(), nonce: rand(), next, exp: Math.floor(now / 1000) + 600 };
}

export function authorizationUrl(cfg: GoogleConfig, pending: PendingSignIn, redirect: string): string {
  const challenge = createHash("sha256").update(pending.verifier).digest("base64url");
  const u = new URL(AUTH_ENDPOINT);
  u.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email profile",
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return u.toString();
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string | null;
}

export class GoogleSignInError extends Error {
  constructor(readonly code: "failed" | "unverified", message: string) {
    super(message);
  }
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  if (parts.length !== 3) throw new GoogleSignInError("failed", "Google sent a malformed ID token");
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new GoogleSignInError("failed", "Google sent an unreadable ID token");
  }
}

/** Checks the ID token's claims. Exported for tests. */
export function checkIdTokenClaims(claims: Record<string, unknown>, cfg: GoogleConfig, nonce: string, now = Date.now()): GoogleIdentity {
  const nowS = Math.floor(now / 1000);
  const skew = 300;
  if (!ISSUERS.has(String(claims.iss))) throw new GoogleSignInError("failed", "ID token is not from Google");
  const aud = claims.aud;
  if (!(aud === cfg.clientId || (Array.isArray(aud) && aud.includes(cfg.clientId)))) throw new GoogleSignInError("failed", "ID token is for another app");
  if (typeof claims.exp !== "number" || claims.exp + skew < nowS) throw new GoogleSignInError("failed", "ID token has expired");
  if (typeof claims.iat === "number" && claims.iat - skew > nowS) throw new GoogleSignInError("failed", "ID token is from the future");
  if (claims.nonce !== nonce) throw new GoogleSignInError("failed", "ID token doesn't match this sign-in");
  if (typeof claims.sub !== "string" || !claims.sub) throw new GoogleSignInError("failed", "ID token has no user id");
  if (typeof claims.email !== "string" || !claims.email.includes("@")) throw new GoogleSignInError("unverified", "Google didn't share an email address");
  if (claims.email_verified !== true && claims.email_verified !== "true") throw new GoogleSignInError("unverified", "This Google account's email address isn't verified");
  return { sub: claims.sub, email: claims.email.trim().toLowerCase(), name: typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 80) : null };
}

/** Swaps the one-time code for the person's identity. */
export async function exchangeCode(
  cfg: GoogleConfig, code: string, pending: PendingSignIn, redirect: string, fetchImpl: typeof fetch = fetch,
): Promise<GoogleIdentity> {
  const res = await fetchImpl(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      code_verifier: pending.verifier,
    }).toString(),
    signal: AbortSignal.timeout(10000),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !body.id_token) {
    throw new GoogleSignInError("failed", `Google refused the sign-in (${body.error ?? res.status}${body.error_description ? `: ${body.error_description}` : ""})`);
  }
  return checkIdTokenClaims(decodeJwtPayload(body.id_token), cfg, pending.nonce);
}

/** Only same-site paths, never `//host` or `/\host`. */
export function safeNext(next: string | null | undefined, fallback = "/trips"): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") && next.length < 500 ? next : fallback;
}

/** The invite token when someone signs in from an invite link (/invite/<token>). */
export function inviteTokenFromNext(next: string): string | null {
  const m = /^\/invite\/([A-Za-z0-9_-]{10,200})$/.exec(next);
  return m ? m[1] : null;
}
