import { EventEmitter } from "node:events";
import { databaseUrl, onServerlessHost } from "@/lib/db/config";

/**
 * "sse": one long-running server (local development, `npm start`): instant updates through
 *        server-sent events from the in-process bus below.
 * "poll": serverless hosts or a shared hosted database, where requests land on different
 *        instances and long-lived connections cost compute time: open pages re-check the trip
 *        every 20 seconds while visible and whenever the app comes back into view.
 */
export function realtimeMode(): "sse" | "poll" {
  return onServerlessHost() || databaseUrl() ? "poll" : "sse";
}

export interface TripEvent {
  tripId: string;
  type: "trip.changed" | "change_set.proposed";
  changeSetId?: string;
  actorId?: string;
  at: string;
}

/**
 * In-process event bus used for live updates in local development. Each open
 * trip page listens through a server-sent-events stream.
 *
 * Limitation: this only reaches browsers connected to the same server process.
 * Hosted deployments use polling instead (realtimeMode); Supabase Realtime is the
 * planned upgrade, see ARCHITECTURE.md.
 */
const g = globalThis as unknown as { __trippyBus?: EventEmitter };
export const bus: EventEmitter = g.__trippyBus ?? (g.__trippyBus = new EventEmitter().setMaxListeners(200));

export function publish(event: Omit<TripEvent, "at">) {
  bus.emit("trip", { ...event, at: new Date().toISOString() } satisfies TripEvent);
}

export function subscribe(tripId: string, fn: (e: TripEvent) => void): () => void {
  const handler = (e: TripEvent) => {
    if (e.tripId === tripId) fn(e);
  };
  bus.on("trip", handler);
  return () => bus.off("trip", handler);
}
