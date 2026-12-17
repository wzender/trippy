import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { limit } from "@/lib/security/rateLimit";
import { applyManualChange, parseOps, previewChange } from "@/lib/services/changeSets";

/**
 * A person's own edit. `preview: true` checks it without saving.
 * Edits saved on a phone while offline also send `clientChangeId` (so a retry is never applied
 * twice) and `expectedVersions` (so an edit to something another person changed meanwhile is
 * refused with `conflict` instead of overwriting their work).
 */
export const POST = withUser(async (user, req: Request, ctx: { params: Promise<{ tripId: string }> }) => {
  const { tripId } = await ctx.params;
  const body = z.object({
    ops: z.unknown(),
    summary: z.string().min(1).max(300),
    preview: z.boolean().optional(),
    clientChangeId: z.string().uuid().optional(),
    expectedVersions: z.record(z.string().uuid(), z.number().int().nonnegative()).optional(),
  }).parse(await req.json());
  const ops = parseOps(body.ops);
  if (body.preview) return { validation: await previewChange(getDb(), user.id, tripId, ops, "manual") };
  await limit(getDb(), "changes", user.id);
  return applyManualChange(getDb(), user.id, tripId, ops, body.summary, {
    clientChangeId: body.clientChangeId, expectedVersions: body.expectedVersions,
  });
});
