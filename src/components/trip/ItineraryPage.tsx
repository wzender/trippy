"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CalendarDays, List, Map as MapIcon, Plus, Rows3, Sparkles } from "lucide-react";
import Link from "next/link";
import type { Item } from "@/lib/domain/types";
import { useT } from "../Providers";
import { CalendarView } from "./CalendarView";
import { ItemEditor } from "./ItemEditor";
import { ListView } from "./ListView";
import { MapView } from "./MapView";
import { TimelineView } from "./TimelineView";
import { useTrip } from "./TripProvider";
import { dayItems, IssueList } from "./ui";

type View = "timeline" | "list" | "calendar" | "map";

export function ItineraryPage() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const { state, issues, error, canEdit, tripId } = useTrip();
  const [view, setView] = useState<View>((params.get("view") as View) ?? "timeline");
  const [editing, setEditing] = useState<Item | "new" | null>(null);

  if (error && !state) return <p className="card p-6 text-red-600">{error}</p>;
  if (!state) return <p className="text-stone-500">{t("common.loading")}</p>;

  const date = state.days.some((d) => d.date === params.get("date")) ? params.get("date")! : state.days[0]?.date ?? state.trip.startDate ?? "";
  const pick = (d: string) => router.replace(`/trips/${tripId}/itinerary?date=${d}&view=${view}`, { scroll: false });
  const switchView = (v: View) => { setView(v); router.replace(`/trips/${tripId}/itinerary?date=${date}&view=${v}`, { scroll: false }); };
  const items = dayItems(state, date);
  const dayIssues = issues.filter((i) => i.date === date || (!i.date && i.itemIds.some((id) => items.some((x) => x.id === id))));
  const visible = dayIssues.filter((i) => i.severity !== "info");
  const info = dayIssues.filter((i) => i.severity === "info");

  const viewBtn = (v: View, Icon: typeof List, label: string) => (
    <button onClick={() => switchView(v)} aria-pressed={view === v}
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm ${view === v ? "bg-white font-semibold shadow-sm dark:bg-stone-700" : "text-stone-600 dark:text-stone-400"}`}>
      <Icon size={15} />{label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {state.days.map((d, i) => (
          <button key={d.id} onClick={() => pick(d.date)}
            className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm ${d.date === date ? "border-brand-500 bg-brand-50 font-semibold text-brand-700 dark:bg-brand-700/20 dark:text-brand-100" : "border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-900"}`}>
            <span className="block text-[11px] text-stone-500">#{i + 1}</span><span dir="ltr">{d.date}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-lg bg-stone-100 p-1 dark:bg-stone-800">
          {viewBtn("timeline", Rows3, t("it.views.timeline"))}
          {viewBtn("list", List, t("it.views.list"))}
          {viewBtn("calendar", CalendarDays, t("it.views.calendar"))}
          {viewBtn("map", MapIcon, t("it.views.map"))}
        </div>
        <div className="flex gap-2">
          <Link href={`/trips/${tripId}/assistant?date=${date}`} className="btn"><Sparkles size={15} />{t("nav.assistant")}</Link>
          {canEdit && <button className="btn-primary" onClick={() => setEditing("new")}><Plus size={15} />{t("it.addActivity")}</button>}
        </div>
      </div>
      {!canEdit && <p className="rounded-lg bg-stone-100 p-2 text-sm text-stone-600 dark:bg-stone-800 dark:text-stone-300">{t("it.viewerHint")}</p>}

      <section className={`card p-3 ${visible.some((i) => i.severity === "error") ? "border-red-300 dark:border-red-900" : ""}`}>
        <h2 className="mb-2 text-sm font-semibold">{t("it.issues")}</h2>
        {visible.length === 0 ? <p className="text-sm text-emerald-700 dark:text-emerald-400">{t("it.noIssues")}</p> : <IssueList issues={visible} />}
        {info.length > 0 && <div className="mt-2 border-t border-stone-100 pt-2 dark:border-stone-800"><IssueList issues={info} compact /></div>}
      </section>

      {view === "timeline" && <TimelineView items={items} issues={dayIssues} onOpen={setEditing} />}
      {view === "list" && <ListView items={items} issues={dayIssues} state={state} onOpen={setEditing} />}
      {view === "calendar" && <CalendarView state={state} date={date} onOpen={setEditing} onPickDay={pick} />}
      {view === "map" && <MapView state={state} dates={[date]} />}

      {editing && <ItemEditor key={editing === "new" ? "new" : editing.id} item={editing === "new" ? null : editing} date={date} onClose={() => setEditing(null)} />}
    </div>
  );
}
