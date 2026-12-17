import { haversineMeters } from "@/lib/domain/time";
import type { MapProvider } from "./types";

/**
 * Used when no maps key is configured. It never invents places or travel
 * times: search returns nothing, and a route gives only the straight-line
 * distance, clearly labelled as an estimate.
 */
export const noMapProvider: MapProvider = {
  id: "none",
  label: "No maps service configured",
  configured: false,
  async searchPlaces() {
    return [];
  },
  async route(from, to) {
    return {
      durationMinutes: null,
      distanceMeters: Math.round(haversineMeters(from, to)),
      quality: "straight_line_estimate",
      source: "straight-line distance between stored coordinates",
      note: "No routing service is configured, so there is no travel time. Real road distance is longer than this.",
    };
  },
};
