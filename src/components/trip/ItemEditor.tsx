"use client";

import { useState } from "react";
import { Lock, LockOpen, Trash2, X } from "lucide-react";
import { CATEGORIES, PRIORITIES, STATUSES, TRANSPORT_MODES, type ChangeOp, type Item, type ItemFields } from "@/lib/domain/types";
import { sourceLabel } from "@/lib/domain/validation";
import { googleMapsSearchUrl } from "@/lib/maps/types";
import { useT } from "../Providers";
import { useTrip } from "./TripProvider";

type Form = {
  title: string; category: string; date: string; startTime: string; endTime: string; notes: string; admissionFee: string;
  reservationInfo: string; transportMode: string; estTravelMinutes: string; estimatedCost: string; costCurrency: string;
  priority: string; status: string; placeName: string; address: string; lat: string; lng: string; website: string;
};

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const orNull = (s: string) => (s.trim() === "" ? null : s.trim());
const numOrNull = (s: string) => (s.trim() === "" || isNaN(Number(s)) ? null : Number(s));

export function ItemEditor({ item, date, onClose }: { item: Item | null; date: string; onClose(): void }) {
  const t = useT();
  const { state, canEdit, applyChange } = useTrip();
  const loc = item?.locationId ? state?.locations.find((l) => l.id === item.locationId) : undefined;
  const initial: Form = {
    title: item?.title ?? "", category: item?.category ?? "attraction", date: item?.date ?? date,
    startTime: str(item?.startTime), endTime: str(item?.endTime), notes: str(item?.notes), admissionFee: str(item?.admissionFee),
    reservationInfo: str(item?.reservationInfo), transportMode: str(item?.transportMode), estTravelMinutes: str(item?.estTravelMinutes),
    estimatedCost: str(item?.estimatedCost), costCurrency: str(item?.costCurrency ?? state?.trip.defaultCurrency),
    priority: item?.priority ?? "normal", status: item?.status ?? "planned",
    placeName: str(loc?.name), address: str(loc?.address), lat: str(loc?.lat), lng: str(loc?.lng), website: str(loc?.website),
  };
  const [f, setF] = useState<Form>(initial);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const locked = !!item?.isLocked;
  const readOnly = !canEdit;

  function fields(): ItemFields {
    const all: ItemFields = {
      title: f.title.trim(), category: f.category as ItemFields["category"], startTime: orNull(f.startTime), endTime: orNull(f.endTime),
      notes: orNull(f.notes), admissionFee: orNull(f.admissionFee), reservationInfo: orNull(f.reservationInfo),
      transportMode: orNull(f.transportMode) as ItemFields["transportMode"], estTravelMinutes: numOrNull(f.estTravelMinutes),
      estimatedCost: numOrNull(f.estimatedCost), costCurrency: orNull(f.costCurrency)?.toUpperCase() ?? null,
      priority: f.priority as ItemFields["priority"], status: f.status as ItemFields["status"],
    };
    const placeChanged = (["placeName", "address", "lat", "lng", "website"] as const).some((k) => f[k] !== initial[k]);
    if (placeChanged) {
      all.location = f.placeName.trim()
        ? { name: f.placeName.trim(), address: orNull(f.address), lat: numOrNull(f.lat), lng: numOrNull(f.lng), website: orNull(f.website) }
        : null;
    }
    if (!item) return all;
    // Only send what changed, so a locked event's notes can be edited without touching its time.
    const changed: ItemFields = {};
    for (const [k, v] of Object.entries(all)) {
      if (k === "location") { changed.location = v as ItemFields["location"]; continue; }
      if (str(v) !== str((item as unknown as Record<string, unknown>)[k])) (changed as Record<string, unknown>)[k] = v;
    }
    return changed;
  }

  async function save() {
    if (!f.title.trim()) return;
    setBusy(true);
    const ops: ChangeOp[] = [];
    const fl = fields();
    if (!item) {
      ops.push({ op: "create_item", date: f.date, fields: { ...fl, title: f.title.trim() } });
    } else {
      if (f.date !== item.date) {
        ops.push({ op: "move_item", itemId: item.id, toDate: f.date });
      }
      if (Object.keys(fl).length) ops.push({ op: "update_item", itemId: item.id, fields: fl });
    }
    if (ops.length === 0) { onClose(); return; }
    const ok = await applyChange(ops, item ? `Edit ${f.title.trim()}` : `Add ${f.title.trim()}`);
    setBusy(false);
    if (ok) onClose();
  }

  async function toggleLock() {
    if (!item) return;
    if (item.isLocked && !confirm(t("it.unlockConfirm", { title: item.title, reason: item.lockReason ?? t("it.locked") }))) return;
    setBusy(true);
    const ok = await applyChange([{ op: "set_lock", itemId: item.id, locked: !item.isLocked }], `${item.isLocked ? "Unlock" : "Lock"} ${item.title}`);
    setBusy(false);
    if (ok) onClose();
  }

  async function remove() {
    if (!item || !confirm(t("it.deleteConfirm", { title: item.title }))) return;
    setBusy(true);
    const ok = await applyChange([{ op: "delete_item", itemId: item.id }], `Delete ${item.title}`);
    setBusy(false);
    if (ok) onClose();
  }

  const field = (key: keyof Form, label: string, props: Record<string, unknown> = {}) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" value={f[key]} onChange={set(key)} disabled={readOnly || busy} {...props} />
    </label>
  );
  const select = (key: keyof Form, label: string, options: readonly string[], prefix: string, allowEmpty = false) => (
    <label className="block">
      <span className="label">{label}</span>
      <select className="input" value={f[key]} onChange={set(key)} disabled={readOnly || busy}>
        {allowEmpty && <option value="">{t("common.none")}</option>}
        {options.map((o) => <option key={o} value={o}>{t(`${prefix}.${o}` as never)}</option>)}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="card max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-b-none p-4 sm:rounded-b-xl sm:p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{item ? item.title : t("it.addActivity")}</h2>
          <button onClick={onClose} aria-label={t("common.close")} className="opacity-60 hover:opacity-100"><X size={20} /></button>
        </div>
        {locked && (
          <div className="mb-3 flex items-start gap-2 rounded-lg bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100">
            <Lock size={16} className="mt-0.5 shrink-0" />
            <span><b>{t("it.locked")}</b>{item?.lockReason ? ` (${item.lockReason})` : ""}. {t("it.lockedHint")}</span>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{field("title", t("f.title"), { maxLength: 300, autoFocus: !item })}</div>
          {select("category", t("f.category"), CATEGORIES, "cat")}
          {field("date", t("f.date"), { type: "date", disabled: readOnly || busy || locked, min: state?.trip.startDate ?? undefined, max: state?.trip.endDate ?? undefined })}
          {field("startTime", t("f.start"), { type: "time", disabled: readOnly || busy || locked })}
          {field("endTime", t("f.end"), { type: "time", disabled: readOnly || busy || locked })}
          {select("transportMode", t("f.transport"), TRANSPORT_MODES, "mode", true)}
          {field("estTravelMinutes", t("f.travelMin"), { type: "number", min: 0, max: 1440 })}
          {field("placeName", t("f.place"))}
          {field("address", t("f.address"))}
          {field("lat", t("f.lat"), { type: "number", step: "any", dir: "ltr" })}
          {field("lng", t("f.lng"), { type: "number", step: "any", dir: "ltr" })}
          {field("website", t("f.website"), { type: "url", dir: "ltr" })}
          {field("admissionFee", t("f.admission"))}
          {field("estimatedCost", t("f.cost"), { type: "number", min: 0, step: "any" })}
          {field("costCurrency", t("f.currency"), { maxLength: 3, dir: "ltr" })}
          {select("priority", t("f.priority"), PRIORITIES, "prio")}
          {select("status", t("f.status"), STATUSES, "status")}
          <div className="sm:col-span-2">{field("reservationInfo", t("f.reservation"))}</div>
          <label className="block sm:col-span-2">
            <span className="label">{t("f.notes")}</span>
            <textarea className="input min-h-20" value={f.notes} onChange={set("notes")} disabled={readOnly || busy} maxLength={5000} />
          </label>
          {loc?.openingHours && (
            <p className="text-xs text-stone-500 sm:col-span-2">
              {t("f.openingHours")}: {loc.openingHours.notes ?? JSON.stringify(loc.openingHours.weekly)} ({sourceLabel(loc)})
            </p>
          )}
          {loc && (
            <p className="text-xs text-stone-500 sm:col-span-2">
              <a className="text-brand-600 underline" href={googleMapsSearchUrl(loc.name, loc.lat, loc.lng)} target="_blank" rel="noreferrer">{t("it.openInMaps")}</a>
              {loc.coordinatesSource ? ` · ${loc.coordinatesSource}` : ""}
            </p>
          )}
          <p className="text-xs text-stone-400 sm:col-span-2">{t("f.photos")}</p>
        </div>
        {!readOnly && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              {item && (
                <button className="btn" onClick={toggleLock} disabled={busy}>
                  {item.isLocked ? <LockOpen size={15} /> : <Lock size={15} />} {item.isLocked ? t("it.unlock") : t("it.lock")}
                </button>
              )}
              {item && !item.isLocked && <button className="btn-danger" onClick={remove} disabled={busy}><Trash2 size={15} />{t("common.delete")}</button>}
            </div>
            <div className="flex gap-2">
              <button className="btn" onClick={onClose} disabled={busy}>{t("common.cancel")}</button>
              <button className="btn-primary" onClick={save} disabled={busy || !f.title.trim()}>{t("common.save")}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
