import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { duplicateTrip } from "@/lib/services/trips";

export const POST = withUser(async (user, req: Request, ctx: { params: Promise<{ tripId: string }> }) => {
  const { tripId } = await ctx.params;
  const { name } = z.object({ name: z.string().min(1).max(200).optional() }).parse(await req.json().catch(() => ({})));
  return { id: await duplicateTrip(getDb(), user.id, tripId, name) };
});
