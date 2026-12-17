import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { databaseUrl, listenDatabaseUrl, onServerlessHost } from "@/lib/db/config";

/**
 * How open trip pages hear about other people's edits.
 *
 * - "sse":  one long-running server (local development, `npm start` without a hosted database):
 *           server-sent events straight from the in-process bus below.
 * - "live": a hosted Postgres. Every change sends a Postgres NOTIFY; each server instance that has
 *           a trip page open LISTENs on a direct (unpooled) connection and passes the event to its
 *           server-sent-event streams. Works across serverless instances.
 * - "poll": no direct connection is available, or TRIPPY_REALTIME=poll: pages re-check every
 *           20 seconds while visible.
 */
export type RealtimeMode = "sse" | "live" | "poll";

export function realtimeMode(): RealtimeMode {
  const hosted = onServerlessHost() || !!databaseUrl();
  if (!hosted) return "sse";
  if (process.env.TRIPPY_REALTIME === "poll" || !databaseUrl() || !listenDatabaseUrl()) return "poll";
  return "live";
}

export const CHANNEL = "trippy_events";

export interface TripEvent {
  tripId: string;
  type: "trip.changed" | "change_set.proposed";
  changeSetId?: string;
  actorId?: string;
  at: string;
}

/** Identifies this server instance, so it ignores the echo of its own notifications. */
export const INSTANCE_ID = randomUUID();

const g = globalThis as unknown as { __trippyBus?: EventEmitter };
export const bus: EventEmitter = g.__trippyBus ?? (g.__trippyBus = new EventEmitter().setMaxListeners(500));

/** Delivers an event to pages connected to this instance. */
export function emitLocal(event: TripEvent) {
  bus.emit("trip", event);
}

/**
 * Tells every open page of the trip that it changed. Call after the change has committed.
 * On a hosted database the event also goes out as a Postgres NOTIFY to the other instances.
 * Never throws: a missed notification only delays an update until the page next refreshes.
 */
export async function publish(event: Omit<TripEvent, "at">): Promise<void> {
  const full: TripEvent = { ...event, at: new Date().toISOString() };
  emitLocal(full);
  if (realtimeMode() !== "live") return;
  try {
    const { getDb } = await import("@/lib/db");
    await getDb().notify?.(CHANNEL, JSON.stringify({ ...full, origin: INSTANCE_ID }));
  } catch (e) {
    console.warn("Live update not sent:", (e as Error).message);
  }
}

export function subscribe(tripId: string, fn: (e: TripEvent) => void): () => void {
  const handler = (e: TripEvent) => {
    if (e.tripId === tripId) fn(e);
  };
  bus.on("trip", handler);
  return () => bus.off("trip", handler);
}

/** Parses a NOTIFY payload; null for anything malformed or sent by this same instance. */
export function parseNotification(payload: string, self: string = INSTANCE_ID): TripEvent | null {
  try {
    const p = JSON.parse(payload) as Partial<TripEvent> & { origin?: string };
    if (p.origin === self || typeof p.tripId !== "string" || (p.type !== "trip.changed" && p.type !== "change_set.proposed")) return null;
    return { tripId: p.tripId, type: p.type, changeSetId: p.changeSetId, actorId: p.actorId, at: String(p.at ?? new Date().toISOString()) };
  } catch {
    return null;
  }
}
