import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { listChangeSets } from "@/lib/services/changeSets";

export const GET = withUser(async (user, _req: Request, ctx: { params: Promise<{ tripId: string }> }) => {
  const { tripId } = await ctx.params;
  return { changeSets: await listChangeSets(getDb(), user.id, tripId) };
});
