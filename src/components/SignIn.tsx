"use client";

import { useState } from "react";
import { api } from "@/lib/client/api";
import { useT } from "./Providers";

type Mode = "local" | "password" | "off";

export function SignIn({ mode, users: initialUsers, next, setupError }: {
  mode: Mode; users: { id: string; name: string }[]; next: string; setupError: string | null;
}) {
  const t = useT();
  const [users, setUsers] = useState(initialUsers);
  const [password, setPassword] = useState("");
  const [unlocked, setUnlocked] = useState(mode === "local");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(setupError);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy("password");
    setError(null);
    try {
      const r = await api<{ users: { id: string; name: string }[] }>("/api/session", { body: { password } });
      setUsers(r.users);
      setUnlocked(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function choose(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api("/api/session", { body: { userId: id, password: mode === "password" ? password : undefined } });
      window.location.assign(next); // full reload so the server layout sees the new cookie
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <h1 className="text-4xl font-bold tracking-tight text-brand-600">trippy.</h1>
      <p className="mb-8 text-stone-500">{t("app.tagline")}</p>
      <div className="card p-5">
        <h2 className="mb-2 text-lg font-semibold">{t("signin.title")}</h2>
        {mode === "off" ? <p className="text-sm text-stone-600">{t("signin.disabled")}</p> : !unlocked ? (
          <form onSubmit={unlock} className="flex flex-col gap-3">
            <label className="text-sm text-stone-600" htmlFor="trippy-password">{t("signin.passwordLabel")}</label>
            <input id="trippy-password" type="password" autoComplete="current-password" className="input" value={password}
              onChange={(e) => setPassword(e.target.value)} autoFocus required />
            <button className="btn-primary py-2.5" disabled={!!busy || !password}>
              {busy ? t("common.loading") : t("signin.continue")}
            </button>
          </form>
        ) : (
          <>
            <p className="mb-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {t(mode === "password" ? "signin.sharedNotice" : "signin.devNotice")}
            </p>
            <div className="flex flex-col gap-2">
              {users.map((u) => (
                <button key={u.id} className="btn justify-start py-2.5" disabled={!!busy} onClick={() => choose(u.id)}>
                  {busy === u.id ? t("common.loading") : t("signin.as", { name: u.name })}
                </button>
              ))}
            </div>
          </>
        )}
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </div>
    </main>
  );
}
