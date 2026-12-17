import { NextResponse } from "next/server";
import { authorizationUrl, googleConfig, newPendingSignIn, redirectUri, safeNext } from "@/lib/auth/google";
import { sealJson } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { clientIp, hit, LIMITS } from "@/lib/security/rateLimit";

export const dynamic = "force-dynamic";
const OAUTH_COOKIE = "trippy_oauth";

/** Starts "Continue with Google": remembers where to come back to, then sends the browser to Google. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNext(url.searchParams.get("next"));
  const back = (error: string) => NextResponse.redirect(new URL(`/signin?error=${error}&next=${encodeURIComponent(next)}`, req.url), 303);
  const cfg = googleConfig();
  if (!cfg) return back("not_configured");
  try {
    const l = LIMITS.signInStart;
    if (!(await hit(getDb(), `signInStart:${clientIp(req)}`, l.limit, l.window)).ok) return back("rate_limited");
  } catch {
    // The database being briefly unreachable shouldn't stop someone signing in; Google limits too.
  }
  const pending = newPendingSignIn(next);
  const res = NextResponse.redirect(authorizationUrl(cfg, pending, redirectUri(req.url)), 303);
  res.cookies.set(OAUTH_COOKIE, sealJson("oauth", pending), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/auth/google", maxAge: 600,
  });
  return res;
}
