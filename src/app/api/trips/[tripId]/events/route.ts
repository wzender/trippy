import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getTrip } from "@/lib/services/repo";
import { realtimeMode, subscribe } from "@/lib/realtime/bus";

/** Server-sent events: tells open trip pages to refresh when someone changes the trip. */
export async function GET(req: Request, ctx: { params: Promise<{ tripId: string }> }) {
  // Hosted copies poll instead (see realtimeMode); don't hold a serverless function open.
  if (realtimeMode() !== "sse") return new Response(null, { status: 204 });
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const { tripId } = await ctx.params;
  const trip = await getDb().asUser(user.id, (sql) => getTrip(sql, tripId));
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (data: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      send({ type: "hello" });
      const unsubscribe = subscribe(tripId, (e) => send({ type: e.type, changeSetId: e.changeSetId, actorId: e.actorId }));
      const ping = setInterval(() => controller.enqueue(encoder.encode(": ping\n\n")), 25000);
      cleanup = () => { clearInterval(ping); unsubscribe(); };
      req.signal.addEventListener("abort", () => { cleanup(); try { controller.close(); } catch {} });
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
