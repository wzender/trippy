"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Archive, Copy, Link2, Trash2 } from "lucide-react";
import { api } from "@/lib/client/api";
import { usePrefs } from "../Providers";
import { useToast } from "../Toast";
import { useTrip } from "./TripProvider";

interface Participant { user_id: string; role: "owner" | "editor" | "viewer"; display_name: string }
interface Invite { id: string; role: string; uses: number; max_uses: number; expires_at: string; revoked_at: string | null }

export function PeoplePage() {
  const { t } = usePrefs();
  const toast = useToast();
  const router = useRouter();
  const { tripId, state, isOwner, canEdit, refresh } = useTrip();
  const [people, setPeople] = useState<Participant[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [link, setLink] = useState<string | null>(null);
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");

  const load = useCallback(async () => {
    const p = await api<{ participants: Participant[] }>(`/api/trips/${tripId}/participants`);
    setPeople(p.participants);
    if (isOwner) setInvites((await api<{ invites: Invite[] }>(`/api/trips/${tripId}/invites`)).invites);
  }, [tripId, isOwner]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch
  useEffect(() => { load().catch(() => undefined); }, [load]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    try { await fn(); after?.(); await load(); } catch (e) { toast({ tone: "error", title: t("common.error"), lines: [(e as Error).message] }); }
  };

  if (!state) return <p className="text-stone-500">{t("common.loading")}</p>;
  const trip = state.trip;

  return (
    <div className="flex flex-col gap-4">
      <section className="card p-4">
        <h2 className="mb-3 text-lg font-semibold">{t("people.title")}</h2>
        <ul className="flex flex-col divide-y divide-stone-100 dark:divide-stone-800">
          {people.map((p) => (
            <li key={p.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>{p.display_name}</span>
              {isOwner ? (
                <span className="flex gap-2">
                  <select className="input w-auto py-1" value={p.role} aria-label={p.display_name}
                    onChange={(e) => run(() => api(`/api/trips/${tripId}/participants`, { method: "PATCH", body: { userId: p.user_id, role: e.target.value } }), refresh)}>
                    {(["owner", "editor", "viewer"] as const).map((r) => <option key={r} value={r}>{t(`trips.role.${r}`)}</option>)}
                  </select>
                  <button className="btn" onClick={() => run(() => api(`/api/trips/${tripId}/participants?userId=${p.user_id}`, { method: "DELETE" }))}>{t("people.remove")}</button>
                </span>
              ) : <span className="text-stone-500">{t(`trips.role.${p.role}`)}</span>}
            </li>
          ))}
        </ul>
      </section>

      {isOwner && (
        <section className="card p-4">
          <h2 className="mb-3 text-lg font-semibold">{t("people.invite")}</h2>
          <div className="flex flex-wrap gap-2">
            <select className="input w-auto" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}>
              <option value="editor">{t("trips.role.editor")}</option>
              <option value="viewer">{t("trips.role.viewer")}</option>
            </select>
            <button className="btn-primary" onClick={() => run(async () => {
              const r = await api<{ token: string }>(`/api/trips/${tripId}/invites`, { body: { role: inviteRole } });
              setLink(`${window.location.origin}/invite/${r.token}`);
            })}><Link2 size={15} />{t("people.createInvite")}</button>
          </div>
          {link && (
            <div className="mt-3 rounded-lg bg-brand-50 p-3 text-sm dark:bg-brand-700/20">
              <p className="mb-2">{t("people.inviteCreated")}</p>
              <div className="flex gap-2">
                <input className="input flex-1 font-mono text-xs" readOnly value={link} dir="ltr" onFocus={(e) => e.target.select()} />
                <button className="btn" onClick={() => navigator.clipboard?.writeText(link).then(() => toast({ tone: "ok", title: t("people.copied") }))}><Copy size={15} />{t("people.copy")}</button>
              </div>
            </div>
          )}
          {invites.filter((i) => !i.revoked_at).length > 0 && (
            <div className="mt-4">
              <h3 className="mb-1 text-sm font-semibold">{t("people.invites")}</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {invites.filter((i) => !i.revoked_at).map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2">
                    <span>{t(`trips.role.${i.role as "editor" | "viewer"}`)} · {t("people.uses", { uses: i.uses, max: i.max_uses })} · <span dir="ltr">{i.expires_at.slice(0, 10)}</span></span>
                    <button className="btn" onClick={() => run(() => api(`/api/trips/${tripId}/invites?id=${i.id}`, { method: "DELETE" }))}>{t("people.revoke")}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {canEdit && <TripDetails key={trip.updatedAt} />}

      <section className="card flex flex-wrap gap-2 p-4">
        <button className="btn" onClick={() => run(async () => {
          const r = await api<{ id: string }>(`/api/trips/${tripId}/duplicate`, { body: {} });
          router.push(`/trips/${r.id}/itinerary`);
        })}><Copy size={15} />{t("trip.duplicate")}</button>
        {isOwner && (
          <>
            <button className="btn" onClick={() => run(() => api(`/api/trips/${tripId}`, { method: "PATCH", body: { archived: trip.status !== "archived" } }), refresh)}>
              <Archive size={15} />{trip.status === "archived" ? t("trip.unarchive") : t("trip.archive")}
            </button>
            <button className="btn-danger" onClick={() => {
              if (!confirm(t("trip.deleteConfirm", { name: trip.name }))) return;
              run(async () => { await api(`/api/trips/${tripId}`, { method: "DELETE" }); localStorage.removeItem("trippy.lastTrip"); router.push("/trips"); });
            }}><Trash2 size={15} />{t("trip.delete")}</button>
          </>
        )}
      </section>
    </div>
  );
}

function TripDetails() {
  const { t } = usePrefs();
  const toast = useToast();
  const { tripId, state, refresh } = useTrip();
  const trip = state!.trip;
  const [f, setF] = useState({
    name: trip.name, description: trip.description ?? "", startDate: trip.startDate ?? "", endDate: trip.endDate ?? "",
    defaultCurrency: trip.defaultCurrency, defaultLanguage: trip.defaultLanguage, defaultTimezone: trip.defaultTimezone,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(`/api/trips/${tripId}`, { method: "PATCH", body: { ...f, description: f.description || null, startDate: f.startDate || null, endDate: f.endDate || null } });
      toast({ tone: "ok", title: t("it.applied") });
      await refresh();
    } catch (err) { toast({ tone: "error", title: t("common.error"), lines: [(err as Error).message] }); }
  }
  return (
    <form onSubmit={save} className="card grid gap-3 p-4 sm:grid-cols-2">
      <h2 className="text-lg font-semibold sm:col-span-2">{t("trip.edit")}</h2>
      <label className="sm:col-span-2"><span className="label">{t("trips.name")}</span><input className="input" required value={f.name} onChange={set("name")} /></label>
      <label><span className="label">{t("trips.start")}</span><input className="input" type="date" value={f.startDate} onChange={set("startDate")} /></label>
      <label><span className="label">{t("trips.end")}</span><input className="input" type="date" value={f.endDate} onChange={set("endDate")} /></label>
      <label><span className="label">{t("trips.currency")}</span><input className="input" maxLength={3} value={f.defaultCurrency} onChange={set("defaultCurrency")} /></label>
      <label><span className="label">{t("trips.language")}</span>
        <select className="input" value={f.defaultLanguage} onChange={set("defaultLanguage")}><option value="en">English</option><option value="he">עברית</option><option value="ja">日本語</option></select>
      </label>
      <label className="sm:col-span-2"><span className="label">{t("trips.timezone")}</span><input className="input" value={f.defaultTimezone} onChange={set("defaultTimezone")} /></label>
      <label className="sm:col-span-2"><span className="label">{t("trips.description")}</span><textarea className="input" rows={2} value={f.description} onChange={set("description")} /></label>
      <div className="sm:col-span-2"><button className="btn-primary" type="submit">{t("common.save")}</button></div>
    </form>
  );
}
