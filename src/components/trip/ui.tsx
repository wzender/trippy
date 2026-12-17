"use client";

import {
  Bed, Car, CircleAlert, Coffee, Footprints, Info, Landmark, MapPin, Plane, Ship, ShoppingBag, Sparkles, Sun, TrainFront, TriangleAlert, Utensils,
} from "lucide-react";
import type { Category, Issue, Item, TripState } from "@/lib/domain/types";
import { toMinutes } from "@/lib/domain/time";
import { usePrefs } from "../Providers";

const ICONS: Record<Category, typeof MapPin> = {
  attraction: Sparkles, museum: Landmark, restaurant: Utensils, hotel: Bed, flight: Plane, cruise: Ship, train: TrainFront,
  car_rental: Car, shopping: ShoppingBag, walking: Footprints, transportation: Car, free_time: Coffee, other: MapPin,
};

export const CATEGORY_COLOR: Record<Category, string> = {
  attraction: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  museum: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  restaurant: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200",
  hotel: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  flight: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  cruise: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-200",
  train: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  car_rental: "bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
  shopping: "bg-pink-100 text-pink-800 dark:bg-pink-900/40 dark:text-pink-200",
  walking: "bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-200",
  transportation: "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
  free_time: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  other: "bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
};

export function CategoryIcon({ category, size = 16 }: { category: Category; size?: number }) {
  const Icon = ICONS[category] ?? MapPin;
  return <Icon size={size} aria-hidden />;
}

export function SeverityIcon({ severity, size = 16 }: { severity: Issue["severity"]; size?: number }) {
  if (severity === "error") return <CircleAlert size={size} className="shrink-0 text-red-600 dark:text-red-400" aria-label="error" />;
  if (severity === "warning") return <TriangleAlert size={size} className="shrink-0 text-amber-600 dark:text-amber-400" aria-label="warning" />;
  return <Info size={size} className="shrink-0 text-sky-600 dark:text-sky-400" aria-label="info" />;
}

export function IssueList({ issues, compact }: { issues: Issue[]; compact?: boolean }) {
  const { issueText } = usePrefs();
  return (
    <ul className={`flex flex-col ${compact ? "gap-1" : "gap-1.5"}`}>
      {issues.map((i) => (
        <li key={i.key} className="flex items-start gap-2 text-sm"><SeverityIcon severity={i.severity} /><span>{issueText(i)}</span></li>
      ))}
    </ul>
  );
}

export function dayItems(state: TripState, date: string): Item[] {
  const day = state.days.find((d) => d.date === date);
  if (!day) return [];
  return state.items
    .filter((i) => i.dayId === day.id)
    .sort((a, b) => (toMinutes(a.startTime) ?? 24 * 60) - (toMinutes(b.startTime) ?? 24 * 60) || a.position - b.position);
}

export function timeRange(i: Item) {
  if (!i.startTime) return "";
  return i.endTime ? `${i.startTime}–${i.endTime}` : i.startTime;
}

export const worstSeverity = (issues: Issue[]) =>
  issues.some((i) => i.severity === "error") ? "error" : issues.some((i) => i.severity === "warning") ? "warning" : issues.length ? "info" : null;

export function SunIcon() { return <Sun size={14} />; }
