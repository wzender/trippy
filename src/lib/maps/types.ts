export interface PlaceResult {
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  providerPlaceId: string | null;
  rating: number | null;
  openNow: boolean | null;
  website: string | null;
}

export interface RouteResult {
  /** Minutes, or null when no routing service could give one. */
  durationMinutes: number | null;
  distanceMeters: number | null;
  /** "verified" only when a routing service answered for this exact trip. */
  quality: "provider" | "straight_line_estimate";
  source: string;
  note: string;
}

export interface MapProvider {
  id: "google" | "none";
  label: string;
  configured: boolean;
  searchPlaces(query: string, near?: { lat: number; lng: number }): Promise<PlaceResult[]>;
  route(from: { lat: number; lng: number }, to: { lat: number; lng: number }, mode: string): Promise<RouteResult>;
}

/** Link that opens Google Maps on the person's own device; needs no API key. */
export function googleMapsSearchUrl(name: string, lat?: number | null, lng?: number | null) {
  const q = lat != null && lng != null ? `${lat},${lng}` : name;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export function googleMapsDirectionsUrl(
  from: { lat: number; lng: number }, to: { lat: number; lng: number }, mode: string | null,
) {
  const travelmode = mode === "walk" ? "walking" : mode === "transit" || mode === "train" ? "transit" : "driving";
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=${travelmode}`;
}
