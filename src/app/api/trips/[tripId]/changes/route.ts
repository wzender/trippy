import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { applyManualChange, parseOps, previewChange } from "@/lib/services/changeSets";

/** A person's own edit. `preview: true` checks it without saving. */
export const POST = withUser(async (user, req: Request, ctx: { params: Promise<{ tripId: string }> }) => {
  const { tripId } = await ctx.params;
  const body = z.object({ ops: z.unknown(), summary: z.string().min(1).max(300), preview: z.boolean().optional() }).parse(await req.json());
  const ops = parseOps(body.ops);
  if (body.preview) return { validation: await previewChange(getDb(), user.id, tripId, ops, "manual") };
  return applyManualChange(getDb(), user.id, tripId, ops, body.summary);
});
