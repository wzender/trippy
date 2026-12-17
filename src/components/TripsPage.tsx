"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Plus, Users } from "lucide-react";
import { api } from "@/lib/client/api";
import type { Trip } from "@/lib/domain/types";
import { useT } from "./Providers";

type Row = Trip & { itemCount: number; participantCount: number };

export function TripsPage() {
  const t = useT();
  const router = useRouter();
  const [trips, setTrips] = useState<Row[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ name: "", startDate: "", endDate: "", defaultCurrency: "USD", defaultLanguage: "en", defaultTimezone: "UTC" });

  const load = useCallback(async () => setTrips((await api<{ trips: Row[] }>("/api/trips")).trips), []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch
  useEffect(() => { load().catch((e) => setError((e as Error).message)); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await api<{ id: string }>("/api/trips", { body: { ...f, startDate: f.startDate || null, endDate: f.endDate || null } });
      router.push(`/trips/${r.id}/itinerary`);
    } catch (err) { setError((err as Error).message); }
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const visible = (trips ?? []).filter((x) => showArchived || x.status !== "archived");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">{t("trips.title")}</h1>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-sm text-stone-600 dark:text-stone-400">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />{t("trips.showArchived")}
          </label>
          <button className="btn-primary" onClick={() => setCreating((v) => !v)}><Plus size={15} />{t("trips.new")}</button>
        </div>
      </div>

      {creating && (
        <form onSubmit={create} className="card grid gap-3 p-4 sm:grid-cols-2">
          <label className="sm:col-span-2"><span className="label">{t("trips.name")}</span><input className="input" required autoFocus value={f.name} onChange={set("name")} /></label>
          <label><span className="label">{t("trips.start")}</span><input className="input" type="date" value={f.startDate} onChange={set("startDate")} /></label>
          <label><span className="label">{t("trips.end")}</span><input className="input" type="date" value={f.endDate} onChange={set("endDate")} /></label>
          <label><span className="label">{t("trips.currency")}</span><input className="input" maxLength={3} value={f.defaultCurrency} onChange={set("defaultCurrency")} /></label>
          <label><span className="label">{t("trips.language")}</span>
            <select className="input" value={f.defaultLanguage} onChange={set("defaultLanguage")}><option value="en">English</option><option value="he">עברית</option><option value="ja">日本語</option></select>
          </label>
          <label className="sm:col-span-2"><span className="label">{t("trips.timezone")}</span><input className="input" value={f.defaultTimezone} onChange={set("defaultTimezone")} placeholder="Asia/Tokyo" /></label>
          <div className="flex gap-2 sm:col-span-2">
            <button className="btn-primary" type="submit">{t("trips.create")}</button>
            <button className="btn" type="button" onClick={() => setCreating(false)}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!trips ? <p className="text-stone-500">{t("common.loading")}</p> : visible.length === 0 ? <p className="card p-6 text-sm text-stone-500">{t("trips.empty")}</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {visible.map((trip) => (
            <Link key={trip.id} href={`/trips/${trip.id}/itinerary`} className="card flex flex-col gap-2 p-4 transition hover:border-brand-500">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold">{trip.name}</h2>
                <span className="chip bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">{t(`trips.role.${trip.role}`)}</span>
              </div>
              {trip.description && <p className="line-clamp-2 text-sm text-stone-500">{trip.description}</p>}
              <p className="flex flex-wrap gap-3 text-xs text-stone-500">
                {trip.startDate && <span className="inline-flex items-center gap-1" dir="ltr"><CalendarDays size={13} />{trip.startDate}{trip.endDate && trip.endDate !== trip.startDate ? ` – ${trip.endDate}` : ""}</span>}
                <span>{t("trips.activities", { n: trip.itemCount })}</span>
                <span className="inline-flex items-center gap-1"><Users size={13} />{t("trips.people", { n: trip.participantCount })}</span>
                {trip.status === "archived" && <span className="chip bg-stone-200 text-stone-700">{t("trips.archived")}</span>}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
