"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { X } from "lucide-react";

interface Toast { id: number; tone: "ok" | "warn" | "error"; title: string; lines?: string[]; action?: { label: string; run(): void } }
const Ctx = createContext<(t: Omit<Toast, "id">) => void>(() => undefined);
export const useToast = () => useContext(Ctx);

let next = 1;
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = (id: number) => setToasts((ts) => ts.filter((t) => t.id !== id));
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = next++;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    setTimeout(() => dismiss(id), t.tone === "ok" && !t.action ? 4000 : 9000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-3 md:bottom-4" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={`pointer-events-auto w-full max-w-md rounded-xl border p-3 text-sm shadow-lg ${
            t.tone === "error" ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
            : t.tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
            : "border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-900"}`}>
            <div className="flex items-start gap-2">
              <div className="flex-1">
                <p className="font-medium">{t.title}</p>
                {t.lines?.map((l, i) => <p key={i} className="mt-1 opacity-90">{l}</p>)}
              </div>
              {t.action && <button className="btn" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
              <button aria-label="Close" onClick={() => dismiss(t.id)} className="opacity-60 hover:opacity-100"><X size={16} /></button>
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
