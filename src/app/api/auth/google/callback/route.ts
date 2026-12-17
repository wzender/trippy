import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { signInWithGoogle } from "@/lib/auth/accounts";
import { exchangeCode, googleConfig, GoogleSignInError, inviteTokenFromNext, redirectUri, type PendingSignIn } from "@/lib/auth/google";
import { COOKIE, openJson, sessionCookieOptions, sign } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
const OAUTH_COOKIE = "trippy_oauth";

/** Google sends the browser back here after the person picked their account. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const store = await cookies();
  const pending = openJson<PendingSignIn>("oauth", store.get(OAUTH_COOKIE)?.value);
  const next = pending?.next ?? "/trips";
  const done = (to: string) => {
    const res = NextResponse.redirect(new URL(to, req.url), 303);
    res.cookies.set(OAUTH_COOKIE, "", { path: "/api/auth/google", maxAge: 0 });
    return res;
  };
  const fail = (error: string) => done(`/signin?error=${error}&next=${encodeURIComponent(next)}`);

  const cfg = googleConfig();
  if (!cfg) return fail("not_configured");
  if (url.searchParams.get("error")) return fail("cancelled"); // e.g. the person pressed Cancel at Google
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!pending || !code || !state || state !== pending.state || pending.exp * 1000 < Date.now()) return fail("expired");

  try {
    const who = await exchangeCode(cfg, code, pending, redirectUri(req.url));
    const outcome = await signInWithGoogle(getDb(), who, { inviteToken: inviteTokenFromNext(next) });
    if (!outcome.ok) return fail(outcome.reason);
    const res = done(next);
    res.cookies.set(COOKIE, sign(outcome.userId), sessionCookieOptions());
    return res;
  } catch (e) {
    if (e instanceof GoogleSignInError) {
      console.warn("Google sign-in refused:", e.message);
      return fail(e.code);
    }
    console.error(e);
    return fail("failed");
  }
}
