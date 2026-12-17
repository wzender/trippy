import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { publish } from "@/lib/realtime/bus";
import { DEMO_TRIP_ID, resetDemoTrip } from "@/lib/services/seed";

/**
 * Restores the Japan demo trip to its original plan. Only the person who runs this copy of
 * trippy may do it (in local development, anyone), because it throws away everyone's edits.
 */
export const POST = withUser(async (user) => {
  if (!user.isAdmin) return NextResponse.json({ error: "Only the owner of this trippy. can reset the demo trip" }, { status: 403 });
  await resetDemoTrip(getDb());
  await publish({ tripId: DEMO_TRIP_ID, type: "trip.changed" });
  return { ok: true };
});
