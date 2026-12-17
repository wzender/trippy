"use client";

import { Lock } from "lucide-react";
import type { Issue, Item, TripState } from "@/lib/domain/types";
import { useT } from "../Providers";
import { CategoryIcon, SeverityIcon, timeRange, worstSeverity } from "./ui";

export function ListView({ items, issues, state, onOpen }: { items: Item[]; issues: Issue[]; state: TripState; onOpen(i: Item): void }) {
  const t = useT();
  if (items.length === 0) return <p className="card p-6 text-center text-sm text-stone-500">{t("it.noActivities")}</p>;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-stone-500">
          <tr className="border-b border-stone-200 dark:border-stone-800">
            <th className="p-2 text-start">{t("f.start")}</th><th className="p-2 text-start">{t("f.title")}</th>
            <th className="p-2 text-start">{t("f.category")}</th><th className="p-2 text-start">{t("f.place")}</th>
            <th className="p-2 text-start">{t("f.status")}</th><th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const loc = i.locationId ? state.locations.find((l) => l.id === i.locationId) : undefined;
            const worst = worstSeverity(issues.filter((x) => x.itemIds.includes(i.id)));
            return (
              <tr key={i.id} onClick={() => onOpen(i)} className="cursor-pointer border-b border-stone-100 last:border-0 hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-800/50">
                <td className="whitespace-nowrap p-2 tabular-nums" dir="ltr">{timeRange(i) || t("it.allDay")}</td>
                <td className="p-2 font-medium">{i.title}</td>
                <td className="p-2"><span className="inline-flex items-center gap-1"><CategoryIcon category={i.category} size={14} />{t(`cat.${i.category}`)}</span></td>
                <td className="p-2 text-stone-500">{loc?.name ?? ""}</td>
                <td className="p-2">{t(`status.${i.status}`)}</td>
                <td className="p-2"><span className="flex items-center gap-1">{i.isLocked && <Lock size={14} className="text-sky-600" />}{worst && <SeverityIcon severity={worst} size={14} />}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
