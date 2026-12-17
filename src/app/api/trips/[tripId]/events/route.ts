import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getTrip } from "@/lib/services/repo";
import { realtimeMode, subscribe } from "@/lib/realtime/bus";
import { acquireListener } from "@/lib/realtime/listener";
import { hit, LIMITS } from "@/lib/security/rateLimit";

/** A stream may stay open this long; then the browser reconnects by itself (Vercel Hobby allows 300 s). */
export const maxDuration = 300;
export const dynamic = "force-dynamic";
const STREAM_MS = 270_000;

/** Server-sent events: tells open trip pages to refresh when someone changes the trip. */
export async function GET(req: Request, ctx: { params: Promise<{ tripId: string }> }) {
  const mode = realtimeMode();
  // 204 tells the browser's EventSource to stop; the page then re-checks on a timer instead.
  if (mode === "poll") return new Response(null, { status: 204 });
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const { tripId } = await ctx.params;
  const db = getDb();
  const trip = await db.asUser(user.id, (sql) => getTrip(sql, tripId));
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  let release = () => {};
  if (mode === "live") {
    const l = LIMITS.liveStream;
    if (!(await hit(db, `liveStream:${user.id}`, l.limit, l.window)).ok) return new Response(null, { status: 204 });
    try {
      release = await acquireListener();
    } catch (e) {
      console.warn("Live updates unavailable:", (e as Error).message);
      return new Response(null, { status: 204 });
    }
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      let open = true;
      const write = (s: string) => { if (open) try { controller.enqueue(encoder.encode(s)); } catch { open = false; } };
      const send = (data: unknown) => write(`data: ${JSON.stringify(data)}\n\n`);
      write("retry: 2000\n\n");
      send({ type: "hello", mode });
      const unsubscribe = subscribe(tripId, (e) => send({ type: e.type, changeSetId: e.changeSetId, actorId: e.actorId }));
      const ping = setInterval(() => write(": ping\n\n"), 25000);
      // End the stream before the host would cut it off; the browser reconnects and the page re-checks.
      const stop = mode === "live" ? setTimeout(() => finish(), STREAM_MS) : null;
      const finish = () => {
        if (!open) return;
        cleanup();
        open = false;
        try { controller.close(); } catch {}
      };
      cleanup = () => { clearInterval(ping); if (stop) clearTimeout(stop); unsubscribe(); release(); };
      req.signal.addEventListener("abort", finish);
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" },
  });
}
