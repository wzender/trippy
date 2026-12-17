"use client";

import { useState } from "react";
import { api } from "@/lib/client/api";
import { useT } from "./Providers";

type Mode = "google" | "local" | "password" | "off";

import type { SignInError } from "@/lib/auth/signInErrors";

export function SignIn({ mode, users: initialUsers, next, setupError, signInError, invited }: {
  mode: Mode; users: { id: string; name: string }[]; next: string; setupError: string | null;
  signInError?: SignInError | null; invited?: boolean;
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
        {mode === "google" ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-stone-600 dark:text-stone-300">{t(invited ? "signin.googleInvited" : "signin.googleIntro")}</p>
            {/* A plain link: the server sends the browser on to Google. */}
            <a className="btn-primary justify-center py-2.5" href={`/api/auth/google?next=${encodeURIComponent(next)}`}>
              <GoogleMark /> {t("signin.google")}
            </a>
            {signInError && <p className="text-sm text-red-600" role="alert">{t(`signin.error.${signInError}`)}</p>}
          </div>
        ) : mode === "off" ? <p className="text-sm text-stone-600">{t("signin.disabled")}</p> : !unlocked ? (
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

function GoogleMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48" className="me-1 rounded-full bg-white p-0.5">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.7 7.1-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2.2 1.5-5 2.4-8.7 2.4-6.3 0-11.6-4.2-13.5-10l-7.8 6C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
