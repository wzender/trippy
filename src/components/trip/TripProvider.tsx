"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/client/api";
import {
  browserStore, isNetworkError, queueChange, syncPending, withPending,
  type OfflineStore, type PendingChange, type SendResult,
} from "@/lib/client/offline";
import type { ChangeOp, Issue, TripState } from "@/lib/domain/types";
import { usePrefs } from "../Providers";
import { useToast } from "../Toast";

export interface TripCtx {
  tripId: string;
  state: TripState | null;
  issues: Issue[];
  error: string | null;
  live: boolean;
  canEdit: boolean;
  isOwner: boolean;
  /** No connection: the trip shown is the copy kept on this phone plus edits waiting to be saved. */
  offline: boolean;
  /** When the copy shown was last loaded from the server, if it came from this phone's cache. */
  cachedAt: string | null;
  /** Edits made offline that aren't saved for everyone yet. */
  pending: number;
  syncing: boolean;
  /** An offline edit the server refused (someone else changed the same thing meanwhile). */
  conflict: PendingChange | null;
  discardConflict(): Promise<void>;
  retryConflict(): Promise<void>;
  refresh(): Promise<boolean>;
  /** Applies a person's edit. Shows the outcome and an Undo action. Returns true when saved (or kept offline). */
  applyChange(ops: ChangeOp[], summary: string): Promise<boolean>;
  undo(changeSetId: string): Promise<boolean>;
}

const Ctx = createContext<TripCtx | null>(null);
/** Exported for component tests. */
export const TripContext = Ctx;
export function useTrip() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTrip outside TripProvider");
  return v;
}

interface ValidationBody { opErrors?: Issue[]; introduced?: Issue[] }
type Realtime = "sse" | "live" | "poll";

/** How often pages re-check when there's no live stream. */
const POLL_MS = 20_000;
/** After this long with no touch or key press, a page drops its live stream and re-checks instead. */
const IDLE_MS = 10 * 60_000;

export function TripProvider({ tripId, children }: { tripId: string; children: ReactNode }) {
  const { t, issueText } = usePrefs();
  const toast = useToast();
  const store = useMemo<OfflineStore>(() => browserStore(), []);
  const [base, setBase] = useState<{ state: TripState; issues: Issue[] } | null>(null);
  const [outbox, setOutbox] = useState<PendingChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [offline, setOffline] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [realtime, setRealtime] = useState<Realtime | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncingRef = useRef(false);

  const reloadOutbox = useCallback(async () => setOutbox(await store.listPending(tripId)), [store, tripId]);

  // What the screens show: the server's trip with this phone's unsaved edits on top.
  const view = useMemo(() => {
    if (!base) return null;
    const waiting = outbox.filter((p) => !p.conflict);
    return waiting.length ? withPending(base.state, waiting) : base;
  }, [base, outbox]);

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ state: TripState; issues: Issue[]; realtime?: Realtime }>(`/api/trips/${tripId}/state`);
      setBase({ state: r.state, issues: r.issues });
      setRealtime(r.realtime ?? "sse");
      setError(null);
      setOffline(false);
      setCachedAt(null);
      void store.putTrip({ tripId, state: r.state, issues: r.issues, savedAt: new Date().toISOString() });
      return true;
    } catch (e) {
      if (isNetworkError(e)) {
        setOffline(true);
        const cached = await store.getTrip(tripId);
        if (cached) {
          setBase((cur) => cur ?? { state: cached.state, issues: cached.issues });
          setCachedAt((cur) => cur ?? cached.savedAt);
          setError(null);
        } else {
          setError(t("offline.viewOnly"));
        }
      } else {
        setError((e as Error).message);
      }
      return false;
    }
  }, [tripId, store, t]);

  const send = useCallback(async (c: PendingChange, force = false): Promise<SendResult> => {
    try {
      await api(`/api/trips/${tripId}/changes`, {
        body: { ops: c.ops, summary: c.summary, clientChangeId: c.clientChangeId, ...(force ? {} : { expectedVersions: c.expectedVersions }) },
      });
      return "saved";
    } catch (e) {
      if (isNetworkError(e)) return "offline";
      if (e instanceof ApiError && (e.status === 429 || e.status >= 500)) return "offline";
      return { refused: (e as Error).message };
    }
  }, [tripId]);

  /** Sends edits made offline, then reloads the trip. */
  const sync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      const queued = await store.listPending(tripId);
      if (queued.some((p) => !p.conflict)) {
        setSyncing(true);
        const r = await syncPending(store, tripId, (c) => send(c));
        if (r.saved > 0 && r.remaining === 0) toast({ tone: "ok", title: t("offline.synced") });
        if (r.conflict && !queued.find((p) => p.clientChangeId === r.conflict!.clientChangeId)?.conflict) {
          toast({ tone: "error", title: t("offline.conflict", { detail: r.conflict.conflict ?? "" }) });
        }
      }
      await reloadOutbox();
      await refresh();
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [store, tripId, send, toast, t, reloadOutbox, refresh]);

  useEffect(() => {
    void sync();
  }, [sync]);

  useEffect(() => {
    const goOnline = () => void sync();
    const goOffline = () => { setOffline(true); setLive(false); };
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [sync]);

  // Other people's edits. "sse"/"live": a server-sent event stream, closed while the page is
  // hidden or untouched for a while (open streams use up the free hosting allowance), with
  // re-checks every 20 seconds as the fallback. "poll": re-checks only.
  useEffect(() => {
    if (!realtime) return;
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let opened = 0;
    let lastActive = Date.now();
    const visible = () => document.visibilityState === "visible";
    const refreshSoon = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refresh(), 150);
    };
    const stopPoll = () => { if (poll) clearInterval(poll); poll = null; };
    const startPoll = () => {
      if (poll) return;
      poll = setInterval(async () => { if (visible() && navigator.onLine !== false) setLive(await refresh()); }, POLL_MS);
    };
    const closeStream = () => { es?.close(); es = null; };
    const openStream = () => {
      if (es || realtime === "poll" || !visible() || navigator.onLine === false) return;
      const stream = new EventSource(`/api/trips/${tripId}/events`);
      es = stream;
      stream.onmessage = (m) => {
        let data: { type?: string };
        try { data = JSON.parse(m.data) as { type?: string }; } catch { return; }
        if (data.type === "hello") {
          setLive(true);
          stopPoll();
          // After a reconnect, catch up on anything missed while the stream was down.
          if (opened++ > 0) refreshSoon();
          return;
        }
        refreshSoon();
      };
      stream.onerror = () => {
        if (stream.readyState === EventSource.CLOSED) {
          // The server said no live stream right now: fall back to re-checking.
          if (es === stream) es = null;
          startPoll();
        } else {
          setLive(false);
        }
      };
    };
    const wake = () => {
      if (!visible()) return;
      lastActive = Date.now();
      if (!es) {
        opened = 1; // the next "hello" triggers a catch-up refresh
        openStream();
        if (realtime === "poll" || !es) startPoll();
        void refresh();
      }
    };
    const onVisibility = () => {
      if (visible()) wake();
      else { closeStream(); stopPoll(); }
    };
    const onActivity = () => {
      const wasIdle = !es && realtime !== "poll";
      lastActive = Date.now();
      if (wasIdle && visible()) { stopPoll(); wake(); }
    };
    const idleCheck = setInterval(() => {
      if (es && Date.now() - lastActive > IDLE_MS) { closeStream(); startPoll(); }
    }, 60_000);

    if (realtime === "poll") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the first load succeeded, so updates are on
      setLive(true);
      startPoll();
    } else {
      openStream();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pointerdown", onActivity, { passive: true });
    window.addEventListener("keydown", onActivity);
    return () => {
      closeStream();
      stopPoll();
      clearInterval(idleCheck);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
    };
  }, [tripId, refresh, realtime]);

  const undo = useCallback(async (changeSetId: string) => {
    try {
      await api(`/api/trips/${tripId}/change-sets/${changeSetId}`, { body: { action: "undo" } });
      toast({ tone: "ok", title: t("it.undo") });
      await refresh();
      return true;
    } catch (e) {
      toast({ tone: "error", title: isNetworkError(e) ? t("offline.banner") : (e as Error).message });
      return false;
    }
  }, [tripId, toast, t, refresh]);

  /** Keeps an edit on this phone until the connection returns. */
  const keepOffline = useCallback(async (ops: ChangeOp[], summary: string, current: TripState) => {
    const q = queueChange(current, ops, summary);
    if (!q.ok) {
      toast({ tone: "error", title: t("it.blocked"), lines: q.blocking.map(issueText) });
      return false;
    }
    await store.putPending(q.change);
    await reloadOutbox();
    setOffline(true);
    toast({ tone: "ok", title: t("offline.savedLocally") });
    return true;
  }, [store, reloadOutbox, toast, t, issueText]);

  const applyChange = useCallback(async (ops: ChangeOp[], summary: string) => {
    const current = view?.state;
    // Edits made offline are saved in order, so a new edit waits behind any that are still queued.
    if (current && (navigator.onLine === false || outbox.length > 0)) {
      const kept = await keepOffline(ops, summary, current);
      if (kept && navigator.onLine !== false) void sync();
      return kept;
    }
    // The id lets a retry after a dropped connection be recognised instead of applied twice.
    const clientChangeId = globalThis.crypto.randomUUID();
    try {
      const r = await api<{ id: string; validation: ValidationBody }>(`/api/trips/${tripId}/changes`, { body: { ops, summary, clientChangeId } });
      const warnings = (r.validation.introduced ?? []).filter((i) => i.severity !== "info");
      toast({
        tone: warnings.length ? "warn" : "ok",
        title: warnings.length ? t("it.appliedWithWarnings") : t("it.applied"),
        lines: warnings.map(issueText),
        action: { label: t("it.undo"), run: () => void undo(r.id) },
      });
      await refresh();
      return true;
    } catch (e) {
      if (current && isNetworkError(e)) return keepOffline(ops, summary, current);
      const v = e instanceof ApiError ? (e.body.validation as ValidationBody | undefined) : undefined;
      const blocking = v ? [...(v.opErrors ?? []), ...(v.introduced ?? []).filter((i) => i.severity === "error")] : [];
      toast({ tone: "error", title: t("it.blocked"), lines: blocking.length ? blocking.map(issueText) : [(e as Error).message] });
      await refresh();
      return false;
    }
  }, [tripId, view, outbox.length, keepOffline, sync, toast, t, issueText, refresh, undo]);

  const conflict = outbox.find((p) => p.conflict) ?? null;

  const discardConflict = useCallback(async () => {
    if (!conflict) return;
    await store.deletePending(conflict.clientChangeId);
    await sync();
  }, [conflict, store, sync]);

  /** Sends the refused edit again against the trip as it is now (the rules are still checked). */
  const retryConflict = useCallback(async () => {
    if (!conflict) return;
    const r = await send(conflict, true);
    if (r === "saved") {
      await store.deletePending(conflict.clientChangeId);
    } else if (r !== "offline") {
      await store.putPending({ ...conflict, conflict: r.refused });
      toast({ tone: "error", title: t("offline.conflict", { detail: r.refused }) });
    }
    await sync();
  }, [conflict, send, store, sync, toast, t]);

  const role = view?.state.trip.role;
  return (
    <Ctx.Provider value={{
      tripId, state: view?.state ?? null, issues: view?.issues ?? [], error, live: live && !offline,
      canEdit: role === "owner" || role === "editor", isOwner: role === "owner",
      offline, cachedAt, pending: outbox.filter((p) => !p.conflict).length, syncing, conflict,
      discardConflict, retryConflict, refresh, applyChange, undo,
    }}>
      {children}
    </Ctx.Provider>
  );
}
