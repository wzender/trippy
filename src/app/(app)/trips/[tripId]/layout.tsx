import { notFound } from "next/navigation";
import { TripProvider } from "@/components/trip/TripProvider";
import { TripHeader } from "@/components/trip/TripHeader";

export default async function TripLayout({ children, params }: { children: React.ReactNode; params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(tripId)) notFound();
  return (
    <TripProvider tripId={tripId}>
      <TripHeader />
      {children}
    </TripProvider>
  );
}
