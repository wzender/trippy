"use client";

import { MapView } from "@/components/trip/MapView";
import { useTrip } from "@/components/trip/TripProvider";
import { useT } from "@/components/Providers";

export default function MapPage() {
  const t = useT();
  const { state } = useTrip();
  if (!state) return <p className="text-stone-500">{t("common.loading")}</p>;
  return <MapView state={state} dates={state.days.map((d) => d.date)} />;
}
