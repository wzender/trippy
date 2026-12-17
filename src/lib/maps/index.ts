import { createGoogleMapProvider } from "./google";
import { noMapProvider } from "./none";
import type { MapProvider } from "./types";

export * from "./types";

export function getMapProvider(): MapProvider {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  return key ? createGoogleMapProvider(key) : noMapProvider;
}
