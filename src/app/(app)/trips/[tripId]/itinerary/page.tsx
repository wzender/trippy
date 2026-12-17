import { Suspense } from "react";
import { ItineraryPage } from "@/components/trip/ItineraryPage";

export const metadata = { title: "Itinerary" };

export default function Page() {
  return <Suspense><ItineraryPage /></Suspense>;
}
