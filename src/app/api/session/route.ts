import { NextResponse } from "next/server";
import { z } from "zod";
import { COOKIE, listLocalUsers, localAuthEnabled, sign } from "@/lib/auth/session";
import { errorResponse } from "@/lib/auth/api";

/** Local development sign-in: choose one of the demo travellers. Not real authentication. */
export async function POST(req: Request) {
  try {
    if (!localAuthEnabled()) return NextResponse.json({ error: "Local sign-in is disabled" }, { status: 403 });
    const { userId } = z.object({ userId: z.string().uuid() }).parse(await req.json());
    const users = await listLocalUsers();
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
