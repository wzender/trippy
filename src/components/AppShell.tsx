"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Briefcase, CalendarDays, Headphones, Languages, Map, Settings, Sparkles, Ticket } from "lucide-react";
import { useT } from "./Providers";
import { ToastProvider } from "./Toast";
import type { MessageKey } from "@/lib/i18n/dictionaries";

const NAV: { key: MessageKey; icon: typeof Map; path: (trip: string | null) => string | null }[] = [
  { key: "nav.trips", icon: Briefcase, path: () => "/trips" },
  { key: "nav.itinerary", icon: CalendarDays, path: (t) => (t ? `/trips/${t}/itinerary` : null) },
  { key: "nav.map", icon: Map, path: (t) => (t ? `/trips/${t}/map` : null) },
  { key: "nav.bookings", icon: Ticket, path: (t) => (t ? `/trips/${t}/bookings` : null) },
  { key: "nav.assistant", icon: Sparkles, path: (t) => (t ? `/trips/${t}/assistant` : null) },
  { key: "nav.interpreter", icon: Languages, path: (t) => (t ? `/trips/${t}/interpreter` : null) },
  { key: "nav.audio", icon: Headphones, path: (t) => (t ? `/trips/${t}/audio-guides` : null) },
  { key: "nav.settings", icon: Settings, path: () => "/settings" },
];

export function AppShell({ user, children }: { user: { id: string; displayName: string }; children: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const inTrip = /^\/trips\/([0-9a-f-]{36})/.exec(pathname)?.[1] ?? null;
  const [lastTrip, setLastTrip] = useState<string | null>(null);
  useEffect(() => {
    if (inTrip) localStorage.setItem("trippy.lastTrip", inTrip);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remember the last opened trip for the nav links
    setLastTrip(inTrip ?? localStorage.getItem("trippy.lastTrip"));
  }, [inTrip]);
  const trip = inTrip ?? lastTrip;

  const items = NAV.map((n) => {
    const href = n.path(trip);
    const active = href ? (href === "/trips" ? pathname === "/trips" : pathname.startsWith(href)) : false;
    return { ...n, href, active };
  });

  return (
    <ToastProvider>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-e border-stone-200 bg-white px-3 py-4 md:flex dark:border-stone-800 dark:bg-stone-900">
          <Link href="/trips" className="mb-1 px-2 text-2xl font-bold tracking-tight text-brand-600">trippy.</Link>
          <p className="mb-6 px-2 text-xs text-stone-500">{t("app.tagline")}</p>
          <nav className="flex flex-1 flex-col gap-0.5">
            {items.map((n) => n.href ? (
              <Link key={n.key} href={n.href} className={`flex items-center gap-2.5 rounded-lg px-2 py-2 text-sm ${n.active ? "bg-brand-50 font-semibold text-brand-700 dark:bg-brand-700/20 dark:text-brand-100" : "text-stone-700 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800"}`}>
                <n.icon size={18} /> {t(n.key)}
              </Link>
            ) : (
              <span key={n.key} title={t("nav.pickTrip")} className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-2 py-2 text-sm text-stone-400 dark:text-stone-600">
                <n.icon size={18} /> {t(n.key)}
              </span>
            ))}
          </nav>
          <Link href="/settings" className="truncate rounded-lg px-2 py-2 text-xs text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800">{user.displayName}</Link>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col pb-20 md:pb-0">
          <header className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3 md:hidden dark:border-stone-800 dark:bg-stone-900">
            <Link href="/trips" className="text-xl font-bold text-brand-600">trippy.</Link>
            <span className="truncate text-xs text-stone-500">{user.displayName}</span>
          </header>
          <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 md:px-6 md:py-6">{children}</main>
        </div>
        <nav className="fixed inset-x-0 bottom-0 z-40 flex overflow-x-auto border-t border-stone-200 bg-white md:hidden dark:border-stone-800 dark:bg-stone-900" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
          {items.map((n) => n.href ? (
            <Link key={n.key} href={n.href} className={`flex min-w-[4.5rem] flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] ${n.active ? "text-brand-600" : "text-stone-500"}`}>
              <n.icon size={20} /> <span className="whitespace-nowrap">{t(n.key)}</span>
            </Link>
          ) : (
            <span key={n.key} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] text-stone-300 dark:text-stone-700">
              <n.icon size={20} /> <span className="whitespace-nowrap">{t(n.key)}</span>
            </span>
          ))}
        </nav>
      </div>
    </ToastProvider>
  );
}
