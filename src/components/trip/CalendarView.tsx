"use client";

import { Lock } from "lucide-react";
import type { Item, TripState } from "@/lib/domain/types";
import { toMinutes } from "@/lib/domain/time";
import { useT } from "../Providers";
import { CATEGORY_COLOR, dayItems } from "./ui";

const HOUR_PX = 56;

/** Hour grid with one column per day of the trip (up to 7 at a time around the selected day). */
export function CalendarView({ state, date, onOpen, onPickDay }: { state: TripState; date: string; onOpen(i: Item): void; onPickDay(d: string): void }) {
  const t = useT();
  const idx = Math.max(0, state.days.findIndex((d) => d.date === date));
  const start = Math.max(0, Math.min(idx - 3, state.days.length - 7));
  const days = state.days.slice(start, start + 7);
  const all = days.flatMap((d) => dayItems(state, d.date));
  const mins = all.flatMap((i) => [toMinutes(i.startTime), toMinutes(i.endTime)]).filter((m): m is number => m !== null);
  const firstHour = Math.max(0, Math.floor((mins.length ? Math.min(...mins) : 8 * 60) / 60) - 1);
  const lastHour = Math.min(24, Math.ceil((mins.length ? Math.max(...mins) : 18 * 60) / 60) + 1);
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);

  return (
    <div className="card overflow-x-auto p-2">
      <div className="flex min-w-fit" dir="ltr">
        <div className="w-12 shrink-0 pt-8">
          {hours.map((h) => <div key={h} style={{ height: HOUR_PX }} className="pe-1 text-end text-[11px] text-stone-400">{String(h).padStart(2, "0")}:00</div>)}
        </div>
        {days.map((d) => {
          const items = dayItems(state, d.date);
          return (
            <div key={d.id} className="min-w-40 flex-1 border-s border-stone-100 dark:border-stone-800">
              <button onClick={() => onPickDay(d.date)} className={`h-8 w-full text-xs font-semibold ${d.date === date ? "text-brand-600" : "text-stone-500"}`}>{d.date}</button>
              <div className="relative" style={{ height: hours.length * HOUR_PX }}>
                {hours.map((h) => <div key={h} style={{ top: (h - firstHour) * HOUR_PX }} className="absolute inset-x-0 border-t border-stone-100 dark:border-stone-800" />)}
                {items.map((i) => {
                  const s = toMinutes(i.startTime);
                  if (s === null) return null;
                  const e = toMinutes(i.endTime) ?? s + 15;
                  return (
                    <button key={i.id} onClick={() => onOpen(i)} title={i.title}
                      style={{ top: ((s - firstHour * 60) / 60) * HOUR_PX, height: Math.max(18, ((e - s) / 60) * HOUR_PX - 2) }}
                      className={`absolute inset-x-1 overflow-hidden rounded-md px-1.5 py-0.5 text-start text-[11px] leading-tight ${CATEGORY_COLOR[i.category]} ${i.isLocked ? "ring-2 ring-sky-400" : ""}`}>
                      <span className="font-semibold">{i.startTime}</span> {i.isLocked && <Lock size={10} className="inline" />} {i.title}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {state.days.length > 7 && <p className="mt-2 text-xs text-stone-500">{t("it.views.calendar")}: {days[0]?.date} – {days.at(-1)?.date}</p>}
    </div>
  );
}
