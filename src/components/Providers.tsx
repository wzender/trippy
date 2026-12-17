"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isLocale, issueMessage, RTL, translate, type Locale, type MessageKey } from "@/lib/i18n/dictionaries";

type Theme = "light" | "dark" | "system";

interface Prefs {
  locale: Locale;
  setLocale(l: Locale): void;
  theme: Theme;
  setTheme(t: Theme): void;
  t(key: MessageKey, params?: Record<string, string | number>): string;
  issueText(i: { code: string; message: string; params: Record<string, string | number> }): string;
}

const Ctx = createContext<Prefs | null>(null);

export function usePrefs() {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePrefs outside Providers");
  return v;
}
export const useT = () => usePrefs().t;

function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function Providers({ initialLocale, children }: { initialLocale: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const [theme, setThemeState] = useState<Theme>("system");

  useEffect(() => {
    const saved = localStorage.getItem("trippy.theme");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the saved preference once on mount
    if (saved === "light" || saved === "dark" || saved === "system") setThemeState(saved);
  }, []);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = () => applyTheme("system");
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [theme]);

  const setLocale = useCallback((l: Locale) => {
    if (!isLocale(l)) return;
    document.cookie = `trippy_locale=${l}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = l;
    document.documentElement.dir = RTL[l] ? "rtl" : "ltr";
    setLocaleState(l);
  }, []);
  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem("trippy.theme", t);
    setThemeState(t);
  }, []);

  const value = useMemo<Prefs>(() => ({
    locale, setLocale, theme, setTheme,
    t: (key, params) => translate(locale, key, params),
    issueText: (i) => issueMessage(locale, i),
  }), [locale, setLocale, theme, setTheme]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
