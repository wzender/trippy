import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAccessPassword, COOKIE, demoPickerEnabled, listLocalUsers, sessionCookieOptions, sign, signInMode } from "@/lib/auth/session";
import { errorResponse } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { clientIp, enforce, LIMITS } from "@/lib/security/rateLimit";

const Body = z.object({
  userId: z.string().uuid().optional(),
  password: z.string().max(200).optional(),
});

/**
 * Demo-traveller sign-in: local development, or the shared-password mode before Google
 * sign-in is set up. Not personal authentication; turned off once Google sign-in is.
 * - { password }          → checks it and returns the travellers to pick from
 * - { password, userId }  → signs in as that traveller
 */
export async function POST(req: Request) {
  try {
    if (!demoPickerEnabled()) {
      return NextResponse.json({ error: signInMode() === "google" ? "Please continue with Google" : "Sign-in is turned off on this server" }, { status: 403 });
    }
    const { userId, password } = Body.parse(await req.json());
    if (signInMode() === "password") {
      await enforce(getDb(), `password:${clientIp(req)}`, LIMITS.password.limit, LIMITS.password.window,
        "Too many password tries. Please wait 15 minutes and try again.");
    }
    if (!checkAccessPassword(password)) {
      await new Promise((r) => setTimeout(r, 1000)); // slows down guessing
      return NextResponse.json({ error: "That password isn't right" }, { status: 401 });
    }
    const users = await listLocalUsers();
    if (!userId) return NextResponse.json({ users: users.map((u) => ({ id: u.id, name: u.display_name })) });
    if (!users.some((u) => u.id === userId)) return NextResponse.json({ error: "Unknown user" }, { status: 400 });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(COOKIE, sign(userId), sessionCookieOptions());
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

/** Signs out. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
  return res;
}
