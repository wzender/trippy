import type { MapProvider, PlaceResult } from "./types";

/**
 * Google Places (New) and Routes APIs, called from the server only with
 * GOOGLE_MAPS_API_KEY. Written against Google's public REST docs; NOT yet
 * exercised against the live service in this project (no key was available).
 */
export function createGoogleMapProvider(apiKey: string): MapProvider {
  return {
    id: "google",
    label: "Google Maps Platform (server key)",
    configured: true,
    async searchPlaces(query, near) {
      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.websiteUri,places.currentOpeningHours.openNow",
        },
        body: JSON.stringify({
          textQuery: query,
          maxResultCount: 5,
          ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 5000 } } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`Google Places search failed (${res.status})`);
      const data = (await res.json()) as {
        places?: {
          id?: string; displayName?: { text?: string }; formattedAddress?: string; location?: { latitude: number; longitude: number };
          rating?: number; currentOpeningHours?: { openNow?: boolean }; googleMapsUri?: string; regularOpeningHours?: { weekdayDescriptions?: string[] }; websiteUri?: string;
        }[];
      };
      return (data.places ?? []).filter((p) => p.location).map((p): PlaceResult => ({
        name: p.displayName?.text ?? "Unnamed place",
        address: p.formattedAddress ?? null,
        lat: p.location!.latitude,
        lng: p.location!.longitude,
        providerPlaceId: p.id ?? null,
        rating: p.rating ?? null,
        openNow: p.currentOpeningHours?.openNow ?? null,
        website: p.websiteUri ?? null,
      }));
    },
    async route(from, to, mode) {
      const travelMode = mode === "walk" ? "WALK" : mode === "transit" || mode === "train" ? "TRANSIT" : "DRIVE";
      const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.duration,routes.distanceMeters" },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
          destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
          travelMode,
        }),
      });
      if (!res.ok) throw new Error(`Google Routes request failed (${res.status})`);
      const data = (await res.json()) as { routes?: { duration?: string; distanceMeters?: number }[] };
      const r = data.routes?.[0];
      if (!r) return { durationMinutes: null, distanceMeters: null, quality: "provider", source: "Google Routes", note: "No route found." };
      return {
        durationMinutes: r.duration ? Math.ceil(parseInt(r.duration, 10) / 60) : null,
        distanceMeters: r.distanceMeters ?? null,
        quality: "provider",
        source: `Google Routes, ${new Date().toISOString().slice(0, 10)}`,
        note: "Current typical conditions from Google; the day itself may differ.",
      };
    },
  };
}
