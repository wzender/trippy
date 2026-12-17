"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import type { Locale } from "@/lib/i18n/dictionaries";
import { usePrefs } from "./Providers";

interface Status {
  database: { kind: string; label: string };
  ai: { id: string; label: string; simulated: boolean; note: string | null; liveTested: boolean };
  maps: { id: string; label: string; configured: boolean; browserEmbed: boolean; liveTested: boolean };
  realtime: { kind: string; multiInstance: boolean };
  auth: { kind: string };
}

export function SettingsPage({ user }: { user: { displayName: string } }) {
  const { t, locale, setLocale, theme, setTheme } = usePrefs();
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { api<Status>("/api/status").then(setStatus).catch(() => undefined); }, []);

  const row = (label: string, value: string, tone: "ok" | "sim" | "off" = "ok", note?: string | null) => (
    <li className="flex flex-col gap-0.5 py-2 text-sm">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className={`chip ${tone === "ok" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" : tone === "sim" ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" : "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300"}`}>{value}</span>
      </span>
      {note && <span className="text-xs text-stone-500">{note}</span>}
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
        <span>{t("settings.account")} <strong>{user.displayName}</strong></span>
        <button className="btn" onClick={async () => { await api("/api/session", { method: "DELETE" }); router.push("/signin"); router.refresh(); }}>{t("signin.switch")}</button>
      </section>
      <section className="card p-4">
        <h2 className="mb-1 text-lg font-semibold">{t("settings.services")}</h2>
        {!status ? <p className="text-sm text-stone-500">{t("common.loading")}</p> : (
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {row(t("settings.database"), status.database.label)}
            {row(t("settings.ai"), status.ai.label, status.ai.simulated ? "sim" : "ok", status.ai.note ?? (status.ai.simulated ? null : t("common.untested")))}
            {row(t("settings.maps"), status.maps.configured ? status.maps.label : t("common.notConfigured"), status.maps.configured ? "ok" : "off",
              status.maps.configured ? t("common.untested") : null)}
            {row(t("settings.realtime"), status.realtime.kind === "polling" ? t("settings.realtimePoll") : t("settings.realtimeLocal"), "sim")}
            {row(t("settings.auth"), status.auth.kind === "local-demo" ? t("settings.authLocal") : status.auth.kind === "shared-password" ? t("settings.authShared") : t("common.notConfigured"), "sim")}
          </ul>
        )}
      </section>
      {(status?.auth.kind === "local-demo" || status?.auth.kind === "shared-password") && (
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
