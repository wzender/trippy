"use client";

import { useState } from "react";
import { api } from "@/lib/client/api";
import { useT } from "./Providers";

export function SignIn({ enabled, users, next }: { enabled: boolean; users: { id: string; name: string }[]; next: string }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function choose(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api("/api/session", { body: { userId: id } });
      window.location.assign(next); // full reload so the server layout sees the new cookie
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <h1 className="text-4xl font-bold tracking-tight text-brand-600">trippy.</h1>
      <p className="mb-8 text-stone-500">{t("app.tagline")}</p>
      <div className="card p-5">
        <h2 className="mb-2 text-lg font-semibold">{t("signin.title")}</h2>
        {!enabled ? <p className="text-sm text-stone-600">{t("signin.disabled")}</p> : (
          <>
            <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">{t("signin.devNotice")}</p>
            <div className="flex flex-col gap-2">
              {users.map((u) => (
                <button key={u.id} className="btn justify-start py-2.5" disabled={!!busy} onClick={() => choose(u.id)}>
                  {busy === u.id ? t("common.loading") : t("signin.as", { name: u.name })}
                </button>
              ))}
            </div>
            {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}
