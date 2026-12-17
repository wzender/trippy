import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ConfigError } from "@/lib/db";
import { ChangeError } from "@/lib/services/changeSets";
import { getSessionUser, type SessionUser } from "./session";

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter?: number) {
    super(message);
  }
}

/** Wraps a route handler: requires a signed-in user and turns errors into JSON. */
export function withUser<A extends unknown[]>(fn: (user: SessionUser, ...args: A) => Promise<Response | unknown>) {
  return async (...args: A): Promise<Response> => {
    try {
      const user = await getSessionUser();
      if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
      const out = await fn(user, ...args);
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function errorResponse(e: unknown): Response {
  if (e instanceof ChangeError) {
    return NextResponse.json({ error: e.message, conflict: e.conflict, validation: e.simulation ? {
      canApply: e.simulation.canApply, opErrors: e.simulation.opErrors, introduced: e.simulation.introduced,
      resolved: e.simulation.resolved, previews: e.simulation.previews } : undefined }, { status: e.status });
  }
  if (e instanceof ConfigError) return NextResponse.json({ error: e.message }, { status: 503 });
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message }, { status: e.status, headers: e.retryAfter ? { "Retry-After": String(e.retryAfter) } : undefined });
  }
  if (e instanceof ZodError) return NextResponse.json({ error: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  const msg = e instanceof Error ? e.message : String(e);
  if (/row-level security|permission denied/i.test(msg)) return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  if (/locked event/i.test(msg)) return NextResponse.json({ error: msg }, { status: 409 });
  console.error(e);
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}
