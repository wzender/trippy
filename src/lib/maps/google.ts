import type { MapProvider, PlaceResult } from "./types";

/**
 * Google Places (New) and Routes APIs, called from the server only with
 * GOOGLE_MAPS_API_KEY. Written against Google's public REST docs. Request and response handling
 * is covered by tests with a fake network (tests/providers.test.ts); the owner's "Test connection"
 * button in Settings runs one real search and one real route (src/lib/serviceChecks.ts).
 */
export function createGoogleMapProvider(apiKey: string, fetchImpl: typeof fetch = fetch): MapProvider {
  const fetch = fetchImpl;
  return {
    id: "google",
    label: "Google Maps Platform (server key)",
    configured: true,
    async searchPlaces(query, near) {
      const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        signal: AbortSignal.timeout(15000),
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
      if (!res.ok) throw new Error(`Google Places search failed (${res.status}${await googleError(res)})`);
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
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "routes.duration,routes.distanceMeters" },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
          destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
          travelMode,
        }),
      });
      if (!res.ok) throw new Error(`Google Routes request failed (${res.status}${await googleError(res)})`);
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

/** Google's own short reason (for example "API key not valid" or "Routes API has not been used"). */
async function googleError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string } } | null;
  const msg = body?.error?.message ?? body?.error?.status;
  return msg ? `: ${String(msg).slice(0, 200)}` : "";
}
