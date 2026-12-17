"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CloudOff, History, RefreshCw, Users } from "lucide-react";
import { useT } from "../Providers";
import { useTrip } from "./TripProvider";

export function TripHeader() {
  const t = useT();
  const { state, live, tripId, pending, syncing } = useTrip();
  const pathname = usePathname();
  if (!state) return null;
  const tr = state.trip;
  const tab = (href: string, label: string, Icon: typeof History) => (
    <Link href={href} className={`btn ${pathname.startsWith(href) ? "border-brand-500 text-brand-700 dark:text-brand-100" : ""}`}><Icon size={15} />{label}</Link>
  );
  return (
    <>
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-bold tracking-tight">{tr.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-stone-500">
          {tr.startDate && <span dir="ltr">{tr.startDate}{tr.endDate && tr.endDate !== tr.startDate ? ` – ${tr.endDate}` : ""}</span>}
          <span className="chip bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">{t(`trips.role.${tr.role}`)}</span>
          {tr.status === "archived" && <span className="chip bg-stone-200 text-stone-700">{t("trips.archived")}</span>}
          <span className="inline-flex items-center gap-1 text-xs"><span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-stone-400"}`} />{live ? t("common.live") : t("common.offline")}</span>
          {pending > 0 && <span className="chip bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{syncing ? t("offline.syncing") : t("offline.pending", { n: pending })}</span>}
        </p>
      </div>
      <div className="flex gap-2">
        {tab(`/trips/${tripId}/history`, t("nav.history"), History)}
        {tab(`/trips/${tripId}/people`, t("nav.people"), Users)}
      </div>
    </div>
    <OfflineBanner />
    </>
  );
}

/** Shown while there's no connection, or when an edit made offline couldn't be saved. */
export function OfflineBanner() {
  const t = useT();
  const { offline, cachedAt, conflict, discardConflict, retryConflict, canEdit } = useTrip();
  if (!offline && !conflict) return null;
  return (
    <div role="status" className="mb-4 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
      {offline && (
        <p className="flex items-start gap-2">
          <CloudOff size={16} className="mt-0.5 shrink-0" />
          <span>
            {canEdit ? t("offline.banner") : t("common.offline")}
            {cachedAt && <> {t("offline.cached", { when: new Date(cachedAt).toLocaleString() })}</>}
          </span>
        </p>
      )}
      {conflict && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">{t("offline.conflict", { detail: `${conflict.summary}. ${conflict.conflict ?? ""}` })}</span>
          <button className="btn" onClick={() => void retryConflict()}><RefreshCw size={14} />{t("offline.retry")}</button>
          <button className="btn" onClick={() => void discardConflict()}>{t("offline.discard")}</button>
        </div>
      )}
    </div>
  );
}
