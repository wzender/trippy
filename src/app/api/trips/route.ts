import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { createTrip, listTrips, tripInputSchema } from "@/lib/services/trips";

export const GET = withUser(async (user) => ({ trips: await getDb().asUser(user.id, (sql) => listTrips(sql)) }));

export const POST = withUser(async (user, req: Request) => {
  const input = tripInputSchema.parse(await req.json());
  return { id: await createTrip(getDb(), user.id, input) };
});
