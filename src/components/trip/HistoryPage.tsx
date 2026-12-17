"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { ChangeSetRecord } from "@/lib/services/changeSets";
import { usePrefs } from "../Providers";
import { useToast } from "../Toast";
import { ProposalCard } from "./ProposalCard";
import { useTrip } from "./TripProvider";

export function HistoryPage() {
  const { t, locale } = usePrefs();
  const toast = useToast();
  const { tripId, canEdit, refresh, state } = useTrip();
  const [sets, setSets] = useState<ChangeSetRecord[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ changeSets: ChangeSetRecord[] }>(`/api/trips/${tripId}/change-sets`);
    setSets(r.changeSets);
  }, [tripId]);
  // Reload when the itinerary changes (including other people's edits).
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch keyed on the trip state
  useEffect(() => { load(); }, [load, state]);

  async function act(cs: ChangeSetRecord, action: "approve" | "reject" | "undo") {
    setBusy(cs.id);
    try {
      await api(`/api/trips/${tripId}/change-sets/${cs.id}`, { body: { action } });
      await Promise.all([load(), refresh()]);
    } catch (e) {
      toast({ tone: "error", title: t("it.blocked"), lines: [(e as Error).message] });
    } finally { setBusy(null); }
  }

  if (!sets) return <p className="text-stone-500">{t("common.loading")}</p>;
  if (sets.length === 0) return <p className="card p-6 text-sm text-stone-500">{t("hist.empty")}</p>;
  const fmt = new Intl.DateTimeFormat(locale === "he" ? "he-IL" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("hist.title")}</h2>
      {sets.map((cs) => (
        <div key={cs.id} className="flex flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <span className={`chip ${cs.source === "ai" ? "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-brand-100" : "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300"}`}>{t(`hist.source.${cs.source}`)}</span>
            {cs.createdByName && <span>{t("hist.by", { name: cs.createdByName })}</span>}
            <span>{fmt.format(parseTs(cs.createdAt))}</span>
          </p>
          <ProposalCard cs={cs} canEdit={canEdit} busy={busy === cs.id} onAction={(a) => act(cs, a)} heading={null} />
        </div>
      ))}
    </div>
  );
}

/** Postgres text timestamps look like "2026-12-17 05:47:02.12+00". */
function parseTs(v: string) {
  return new Date(v.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
}
