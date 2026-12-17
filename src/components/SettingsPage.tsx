"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { Locale } from "@/lib/i18n/dictionaries";
import { usePrefs } from "./Providers";

interface Check { ok: boolean; detail: string; checkedAt: string }

interface Status {
  database: { kind: string; label: string };
  ai: { id: string; label: string; simulated: boolean; note: string | null; lastCheck: Check | null };
  maps: { id: string; label: string; configured: boolean; browserEmbed: boolean; lastCheck: Check | null };
  realtime: { kind: string; multiInstance: boolean };
  auth: { kind: string };
  canRunChecks: boolean;
}

export function SettingsPage({ user }: { user: { displayName: string; email: string | null; isAdmin: boolean } }) {
  const { t, locale, setLocale, theme, setTheme } = usePrefs();
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState<"ai" | "maps" | null>(null);
  const load = () => api<Status>("/api/status").then(setStatus).catch(() => undefined);
  useEffect(() => { void load(); }, []);

  const when = (iso: string) => new Date(iso).toLocaleString(locale === "he" ? "he-IL" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
  const checkNote = (c: Check | null) => !c ? t("common.untested") : t(c.ok ? "settings.lastOk" : "settings.lastFailed", { when: when(c.checkedAt), detail: c.detail });
  const runCheck = async (service: "ai" | "maps") => {
    setChecking(service);
    try { await api("/api/status", { body: { service } }); } catch (e) { setMsg((e as Error).message); }
    await load();
    setChecking(null);
  };
  const checkButton = (service: "ai" | "maps") => status?.canRunChecks && (
    <button className="btn mt-1 self-start text-xs" disabled={!!checking} onClick={() => void runCheck(service)}>
      {checking === service ? t("settings.checking") : t("settings.checkNow")}
    </button>
  );

  const row = (label: string, value: string, tone: "ok" | "sim" | "off" = "ok", note?: string | null, extra?: React.ReactNode) => (
    <li className="flex flex-col gap-0.5 py-2 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className={`chip ${tone === "ok" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" : tone === "sim" ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" : "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300"}`}>{value}</span>
      </span>
      {note && <span className="text-xs text-stone-500">{note}</span>}
      {extra}
    </li>
  );

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">{t("settings.title")}</h1>
      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        <label><span className="label">{t("settings.language")}</span>
          <select className="input" value={locale} onChange={(e) => setLocale(e.target.value as Locale)}><option value="en">English</option><option value="he">עברית</option></select>
        </label>
        <label><span className="label">{t("settings.theme")}</span>
          <select className="input" value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)}>
            <option value="system">{t("settings.theme.system")}</option><option value="light">{t("settings.theme.light")}</option><option value="dark">{t("settings.theme.dark")}</option>
          </select>
        </label>
      </section>
      <section className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
        <span>{t("settings.account")} <strong>{user.displayName}</strong>{user.email && !user.email.endsWith("@trippy.local") && <span className="text-stone-500"> · {user.email}</span>}</span>
        <button className="btn" onClick={async () => { await api("/api/session", { method: "DELETE" }); router.push("/signin"); router.refresh(); }}>
          {status?.auth.kind === "google" ? t("signin.signOut") : t("signin.switch")}
        </button>
      </section>
      <section className="card p-4">
        <h2 className="mb-1 text-lg font-semibold">{t("settings.services")}</h2>
        {!status ? <p className="text-sm text-stone-500">{t("common.loading")}</p> : (
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {row(t("settings.database"), status.database.label)}
            {row(t("settings.ai"), status.ai.label, status.ai.simulated ? "sim" : status.ai.lastCheck?.ok === false ? "off" : "ok",
              status.ai.note ?? (status.ai.simulated ? null : checkNote(status.ai.lastCheck)), !status.ai.simulated && checkButton("ai"))}
            {row(t("settings.maps"), status.maps.configured ? status.maps.label : t("common.notConfigured"), status.maps.configured && status.maps.lastCheck?.ok !== false ? "ok" : "off",
              status.maps.configured ? checkNote(status.maps.lastCheck) : null, status.maps.configured && checkButton("maps"))}
            {row(t("settings.realtime"), status.realtime.kind === "live" ? t("settings.realtimeLive") : status.realtime.kind === "polling" ? t("settings.realtimePoll") : t("settings.realtimeLocal"),
              status.realtime.kind === "live" ? "ok" : "sim")}
            {row(t("settings.auth"), status.auth.kind === "google" ? t("settings.authGoogle") : status.auth.kind === "local-demo" ? t("settings.authLocal") : status.auth.kind === "shared-password" ? t("settings.authShared") : t("common.notConfigured"),
              status.auth.kind === "google" ? "ok" : "sim")}
          </ul>
        )}
      </section>
      {msg && !user.isAdmin && <p className="text-sm text-red-600">{msg}</p>}
      {user.isAdmin && (
        <section className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <span>{msg ?? ""}</span>
          <button className="btn-danger" onClick={async () => {
            if (!confirm(t("settings.resetConfirm"))) return;
            try { await api("/api/demo/reset", { body: {} }); setMsg(t("settings.resetDone")); } catch (e) { setMsg((e as Error).message); }
          }}>{t("settings.resetDemo")}</button>
        </section>
      )}
    </div>
  );
}
