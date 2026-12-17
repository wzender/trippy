import { NextResponse } from "next/server";
import { z } from "zod";
import { checkAccessPassword, COOKIE, listLocalUsers, localAuthEnabled, sign } from "@/lib/auth/session";
import { errorResponse } from "@/lib/auth/api";

const Body = z.object({
  userId: z.string().uuid().optional(),
  password: z.string().max(200).optional(),
});

/**
 * Demo sign-in: choose one of the demo travellers. Not real per-person authentication.
 * With TRIPPY_ACCESS_PASSWORD set, the shared password is required first:
 * - { password }          → checks it and returns the travellers to pick from
 * - { password, userId }  → signs in as that traveller
 */
export async function POST(req: Request) {
  try {
    if (!localAuthEnabled()) return NextResponse.json({ error: "Sign-in is turned off on this server" }, { status: 403 });
    const { userId, password } = Body.parse(await req.json());
    if (!checkAccessPassword(password)) {
      await new Promise((r) => setTimeout(r, 1000)); // slows down guessing
      return NextResponse.json({ error: "That password isn't right" }, { status: 401 });
    }
    const users = await listLocalUsers();
    if (!userId) return NextResponse.json({ users: users.map((u) => ({ id: u.id, name: u.display_name })) });
    if (!users.some((u) => u.id === userId)) return NextResponse.json({ error: "Unknown user" }, { status: 400 });
    const res = NextResponse.json({ ok: true });
    res.cookies.set(COOKIE, sign(userId), { httpOnly: true, sameSite: "lax", path: "/", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 30 });
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
