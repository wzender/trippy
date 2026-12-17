"use client";

import { simulateChange } from "@/lib/domain/changes";
import { validateItinerary } from "@/lib/domain/validation";
import type { ChangeOp, Issue, TripState } from "@/lib/domain/types";

/**
 * Offline support for trip pages.
 *
 * - The last copy of each trip the phone loaded is kept, so the trip still opens without a
 *   connection (the service worker keeps the page itself).
 * - Edits made while offline go into an outbox on the phone, each with its own id
 *   (clientChangeId). When the connection returns they are sent in order. The server ignores
 *   an id it has already saved, so sending twice is harmless, and refuses an edit whose
 *   activities someone else changed in the meantime (expectedVersions); that edit is kept
 *   and shown as a conflict the person can discard or try again.
 */

export interface CachedTrip { tripId: string; state: TripState; issues: Issue[]; savedAt: string }

export interface PendingChange {
  clientChangeId: string;
  tripId: string;
  ops: ChangeOp[];
  summary: string;
  expectedVersions: Record<string, number>;
  createdAt: string;
  /** Set when the server refused it; the person decides what happens next. */
  conflict?: string;
}

export interface OfflineStore {
  getTrip(tripId: string): Promise<CachedTrip | undefined>;
  putTrip(trip: CachedTrip): Promise<void>;
  listPending(tripId: string): Promise<PendingChange[]>;
  putPending(change: PendingChange): Promise<void>;
  deletePending(clientChangeId: string): Promise<void>;
}

/** In-memory store: used by tests, and as a fallback where IndexedDB is unavailable. */
export function memoryStore(): OfflineStore {
  const trips = new Map<string, CachedTrip>();
  const pending = new Map<string, PendingChange>();
  return {
    async getTrip(id) { return trips.get(id) && structuredClone(trips.get(id)); },
    async putTrip(t) { trips.set(t.tripId, structuredClone(t)); },
    async listPending(id) { return [...pending.values()].filter((p) => p.tripId === id).sort(byCreated).map((p) => structuredClone(p)); },
    async putPending(p) { pending.set(p.clientChangeId, structuredClone(p)); },
    async deletePending(id) { pending.delete(id); },
  };
}

function byCreated(a: PendingChange, b: PendingChange) {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

const DB_NAME = "trippy-offline";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** IndexedDB store on the phone. Falls back to memory when IndexedDB can't be opened. */
export function browserStore(): OfflineStore {
  if (typeof indexedDB === "undefined") return memoryStore();
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("trips", { keyPath: "tripId" });
      r.result.createObjectStore("pending", { keyPath: "clientChangeId" }).createIndex("tripId", "tripId");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
  const tx = async (store: "trips" | "pending", mode: IDBTransactionMode) => (await open()).transaction(store, mode).objectStore(store);
  const fallback = memoryStore();
  const safe = <A extends unknown[], R>(fn: (...a: A) => Promise<R>, alt: (...a: A) => Promise<R>) =>
    async (...a: A) => { try { return await fn(...a); } catch { return alt(...a); } };
  return {
    getTrip: safe(async (id: string) => (await req((await tx("trips", "readonly")).get(id))) as CachedTrip | undefined, fallback.getTrip),
    putTrip: safe(async (t: CachedTrip) => { await req((await tx("trips", "readwrite")).put(t)); }, fallback.putTrip),
    listPending: safe(async (id: string) => ((await req((await tx("pending", "readonly")).index("tripId").getAll(id))) as PendingChange[]).sort(byCreated), fallback.listPending),
    putPending: safe(async (p: PendingChange) => { await req((await tx("pending", "readwrite")).put(p)); }, fallback.putPending),
    deletePending: safe(async (id: string) => { await req((await tx("pending", "readwrite")).delete(id)); }, fallback.deletePending),
  };
}

/** True when a failed request never reached the server (no connection), rather than being refused. */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return e instanceof TypeError; // fetch rejects with TypeError when the network is down
}

/**
 * What the person sees: the last trip from the server with their unsaved edits applied on top.
 * An edit that no longer applies cleanly is left out of the picture (it stays in the outbox).
 */
export function withPending(base: TripState, pending: PendingChange[]): { state: TripState; issues: Issue[] } {
  let state = base;
  for (const p of pending) {
    if (p.conflict) continue;
    const sim = simulateChange(state, p.ops, "manual");
    if (sim.opErrors.length === 0) state = sim.state;
  }
  return { state, issues: validateItinerary(state) };
}

/** Prepares an edit made offline: checked against the rules now, stored with the versions it saw. */
export function queueChange(base: TripState, ops: ChangeOp[], summary: string, now = new Date()):
  { ok: true; change: PendingChange; state: TripState; introduced: Issue[] } | { ok: false; blocking: Issue[] } {
  const sim = simulateChange(base, ops, "manual");
  if (!sim.canApply) return { ok: false, blocking: [...sim.opErrors, ...sim.introduced.filter((i) => i.severity === "error")] };
  return {
    ok: true,
    state: sim.state,
    introduced: sim.introduced,
    change: {
      clientChangeId: globalThis.crypto.randomUUID(),
      tripId: base.trip.id,
      ops: sim.ops,
      summary,
      expectedVersions: sim.expectedVersions,
      createdAt: now.toISOString(),
    },
  };
}

export type SendResult = "saved" | "offline" | { refused: string };

/**
 * Sends the outbox for one trip, oldest first, and stops at the first edit that can't be sent
 * (no connection) or was refused (marked as a conflict). Edits queued after a conflict wait,
 * because they may depend on it.
 */
export async function syncPending(store: OfflineStore, tripId: string, send: (c: PendingChange) => Promise<SendResult>):
  Promise<{ saved: number; remaining: number; conflict?: PendingChange }> {
  const list = await store.listPending(tripId);
  let saved = 0;
  for (const change of list) {
    if (change.conflict) return { saved, remaining: list.length - saved, conflict: change };
    const r = await send(change);
    if (r === "saved") {
      await store.deletePending(change.clientChangeId);
      saved++;
      continue;
    }
    if (r === "offline") return { saved, remaining: list.length - saved };
    const flagged = { ...change, conflict: r.refused };
    await store.putPending(flagged);
    return { saved, remaining: list.length - saved, conflict: flagged };
  }
  return { saved, remaining: 0 };
}
