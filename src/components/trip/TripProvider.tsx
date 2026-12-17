"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "@/lib/client/api";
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
  refresh(): Promise<void>;
  /** Applies a person's edit. Shows the outcome and an Undo action. Returns true when saved. */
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

export function TripProvider({ tripId, children }: { tripId: string; children: ReactNode }) {
  const { t, issueText } = usePrefs();
  const toast = useToast();
  const [state, setState] = useState<TripState | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ state: TripState; issues: Issue[] }>(`/api/trips/${tripId}/state`);
      setState(r.state);
      setIssues(r.issues);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [tripId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load of the trip
    refresh();
    const es = new EventSource(`/api/trips/${tripId}/events`);
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.onmessage = (m) => {
      const data = JSON.parse(m.data) as { type: string };
      if (data.type === "hello") return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(refresh, 150);
    };
    return () => es.close();
  }, [tripId, refresh]);

  const undo = useCallback(async (changeSetId: string) => {
    try {
      await api(`/api/trips/${tripId}/change-sets/${changeSetId}`, { body: { action: "undo" } });
      toast({ tone: "ok", title: t("it.undo") });
      await refresh();
      return true;
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
      return false;
    }
  }, [tripId, toast, t, refresh]);

  const applyChange = useCallback(async (ops: ChangeOp[], summary: string) => {
    try {
      const r = await api<{ id: string; validation: ValidationBody }>(`/api/trips/${tripId}/changes`, { body: { ops, summary } });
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
      const v = e instanceof ApiError ? (e.body.validation as ValidationBody | undefined) : undefined;
      const blocking = v ? [...(v.opErrors ?? []), ...(v.introduced ?? []).filter((i) => i.severity === "error")] : [];
      toast({ tone: "error", title: t("it.blocked"), lines: blocking.length ? blocking.map(issueText) : [(e as Error).message] });
      await refresh();
      return false;
    }
  }, [tripId, toast, t, issueText, refresh, undo]);

  const role = state?.trip.role;
  return (
    <Ctx.Provider value={{ tripId, state, issues, error, live, canEdit: role === "owner" || role === "editor", isOwner: role === "owner", refresh, applyChange, undo }}>
      {children}
    </Ctx.Provider>
  );
}
