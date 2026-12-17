"use client";

import { ExternalLink } from "lucide-react";
import type { Location, TripState } from "@/lib/domain/types";
import { haversineMeters } from "@/lib/domain/time";
import { googleMapsDirectionsUrl, googleMapsSearchUrl } from "@/lib/maps/types";
import { useT } from "../Providers";
import { dayItems } from "./ui";

const COLORS = ["#0f6e65", "#e8774f", "#6d5bd0", "#2b8bd6", "#c2416b", "#7a9a1a", "#b7791f"];
const EMBED_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY;

interface Stop { loc: Location & { lat: number; lng: number }; titles: string[]; n: number }

function stopsFor(state: TripState, date: string): Stop[] {
  const stops: Stop[] = [];
  for (const item of dayItems(state, date)) {
    const loc = item.locationId ? state.locations.find((l) => l.id === item.locationId) : undefined;
    if (!loc || loc.lat == null || loc.lng == null) continue;
    const last = stops.at(-1);
    if (last && last.loc.id === loc.id) { last.titles.push(item.title); continue; }
    stops.push({ loc: loc as Stop["loc"], titles: [item.title], n: stops.length + 1 });
  }
  return stops;
}

/**
 * Schematic map drawn from stored coordinates. It is not a street map and does
 * not show roads; "Open in Google Maps" links open the real map on the device.
 */
export function MapView({ state, dates }: { state: TripState; dates: string[] }) {
  const t = useT();
  const routes = dates.map((d, i) => ({ date: d, color: COLORS[i % COLORS.length], stops: stopsFor(state, d) })).filter((r) => r.stops.length);
  const all = routes.flatMap((r) => r.stops);
  const missing = dates.flatMap((d) => dayItems(state, d)).filter((i) => i.category !== "transportation" && i.category !== "free_time" &&
    !state.locations.some((l) => l.id === i.locationId && l.lat != null));

  if (all.length === 0) return <p className="card p-6 text-center text-sm text-stone-500">{t("map.noCoords", { names: missing.map((m) => m.title).join(", ") || "—" })}</p>;

  const W = 800, H = 480, PAD = 48;
  const lats = all.map((s) => s.loc.lat), lngs = all.map((s) => s.loc.lng);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const minX = Math.min(...lngs) * kx, maxX = Math.max(...lngs) * kx, minY = Math.min(...lats), maxY = Math.max(...lats);
  const span = Math.max(maxX - minX, maxY - minY, 0.002);
  const scale = Math.min((W - 2 * PAD) / Math.max(maxX - minX, span * 0.3), (H - 2 * PAD) / Math.max(maxY - minY, span * 0.3));
  const px = (s: Stop) => ({
    x: W / 2 + (s.loc.lng * kx - (minX + maxX) / 2) * scale,
    y: H / 2 - (s.loc.lat - (minY + maxY) / 2) * scale,
  });

  const embedRoute = routes[0];
  const embedSrc = EMBED_KEY && embedRoute && embedRoute.stops.length >= 2
    ? `https://www.google.com/maps/embed/v1/directions?key=${encodeURIComponent(EMBED_KEY)}&origin=${embedRoute.stops[0].loc.lat},${embedRoute.stops[0].loc.lng}` +
      `&destination=${embedRoute.stops.at(-1)!.loc.lat},${embedRoute.stops.at(-1)!.loc.lng}` +
      (embedRoute.stops.length > 2 ? `&waypoints=${embedRoute.stops.slice(1, -1).slice(0, 20).map((s) => `${s.loc.lat},${s.loc.lng}`).join("|")}` : "") + "&mode=driving"
    : null;

  return (
    <div className="flex flex-col gap-3">
      {embedSrc && (
        <div className="card overflow-hidden">
          <iframe title="Google map" src={embedSrc} className="h-96 w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
          <p className="p-2 text-xs text-stone-500">{t("map.embedNote")}</p>
        </div>
      )}
      <div className="card overflow-hidden">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full bg-sky-50 dark:bg-slate-900" role="img" aria-label={t("map.title")}>
          {routes.map((r) => (
            <polyline key={r.date} points={r.stops.map((s) => { const p = px(s); return `${p.x},${p.y}`; }).join(" ")}
              fill="none" stroke={r.color} strokeWidth={3} strokeDasharray="8 6" strokeLinejoin="round" opacity={0.8} />
          ))}
          {routes.map((r) => r.stops.map((s) => {
            const p = px(s);
            return (
              <g key={`${r.date}-${s.n}`}>
                <circle cx={p.x} cy={p.y} r={13} fill={r.color} stroke="white" strokeWidth={2} />
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={12} fontWeight={700} fill="white">{s.n}</text>
                <text x={p.x + 17} y={p.y + 4} fontSize={13} className="fill-stone-700 dark:fill-stone-200">{s.loc.name}</text>
              </g>
            );
          }))}
        </svg>
        <p className="border-t border-stone-100 p-2 text-xs text-stone-500 dark:border-stone-800">{t("map.schematic")}</p>
      </div>
      {routes.map((r) => (
        <div key={r.date} className="card p-3">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><span className="h-3 w-3 rounded-full" style={{ background: r.color }} />{r.date}</p>
          <ol className="flex flex-col gap-1.5 text-sm">
            {r.stops.map((s, i) => {
              const nextStop = r.stops[i + 1];
              return (
                <li key={s.n}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{s.n}.</span> {s.loc.name}
                    <a className="inline-flex items-center gap-0.5 text-xs text-brand-600 underline" href={googleMapsSearchUrl(s.loc.name, s.loc.lat, s.loc.lng)} target="_blank" rel="noreferrer">
                      {t("it.openInMaps")}<ExternalLink size={11} />
                    </a>
                  </div>
                  <p className="text-xs text-stone-500">{s.titles.join(" · ")}{s.loc.coordinatesSource ? ` · ${s.loc.coordinatesSource}` : ""}</p>
                  {nextStop && (
                    <p className="ms-4 text-xs text-stone-500">
                      ↓ {t("map.straight", { km: (haversineMeters(s.loc, nextStop.loc) / 1000).toFixed(1) })} ·{" "}
                      <a className="text-brand-600 underline" href={googleMapsDirectionsUrl(s.loc, nextStop.loc, "drive")} target="_blank" rel="noreferrer">{t("it.directions")}</a>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {missing.length > 0 && <p className="text-xs text-stone-500">{t("map.noCoords", { names: missing.map((m) => m.title).join(", ") })}</p>}
    </div>
  );
}
