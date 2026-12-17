"use client";

import { Clock } from "lucide-react";
import type { MessageKey } from "@/lib/i18n/dictionaries";
import { useT } from "../Providers";

export function Placeholder({ title, body }: { title: MessageKey; body: MessageKey }) {
  const t = useT();
  return (
    <div className="card flex flex-col items-start gap-2 p-6">
      <span className="chip bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300"><Clock size={13} />{t("phase.title")}</span>
      <h2 className="text-lg font-semibold">{t(title)}</h2>
      <p className="text-sm text-stone-600 dark:text-stone-400">{t(body)}</p>
    </div>
  );
}
