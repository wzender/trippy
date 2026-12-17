import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { approveChange, rejectChange, undoChange } from "@/lib/services/changeSets";

/** approve / reject an AI proposal, or undo an applied change. */
export const POST = withUser(async (user, req: Request, ctx: { params: Promise<{ tripId: string; changeSetId: string }> }) => {
  const { tripId, changeSetId } = await ctx.params;
  const { action } = z.object({ action: z.enum(["approve", "reject", "undo"]) }).parse(await req.json());
  const db = getDb();
  if (action === "approve") return approveChange(db, user.id, tripId, changeSetId);
  if (action === "reject") { await rejectChange(db, user.id, tripId, changeSetId); return { ok: true }; }
  return undoChange(db, user.id, tripId, changeSetId);
});
