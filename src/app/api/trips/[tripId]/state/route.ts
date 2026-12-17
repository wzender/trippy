import { HttpError, withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { validateItinerary } from "@/lib/domain/validation";
import { realtimeMode } from "@/lib/realtime/bus";
import { loadTripState } from "@/lib/services/repo";

export const GET = withUser(async (user, _req: Request, ctx: { params: Promise<{ tripId: string }> }) => {
  const { tripId } = await ctx.params;
  const state = await getDb().asUser(user.id, (sql) => loadTripState(sql, tripId));
  if (!state) throw new HttpError(404, "Trip not found");
  return { state, issues: validateItinerary(state), realtime: realtimeMode() };
});
