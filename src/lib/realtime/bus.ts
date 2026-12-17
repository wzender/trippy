import { EventEmitter } from "node:events";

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
 * A multi-instance deployment (e.g. Vercel) needs Supabase Realtime instead;
 * see ARCHITECTURE.md.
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
