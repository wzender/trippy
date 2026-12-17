import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/api";
import { localAuthEnabled } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { publish } from "@/lib/realtime/bus";
import { DEMO_TRIP_ID, resetDemoTrip } from "@/lib/services/seed";

/** Local development only: restores the Japan demo trip to its original plan. */
export const POST = withUser(async () => {
  if (!localAuthEnabled()) return NextResponse.json({ error: "Only available in local development" }, { status: 403 });
  await resetDemoTrip(getDb());
  publish({ tripId: DEMO_TRIP_ID, type: "trip.changed" });
  return { ok: true };
});
