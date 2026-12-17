import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { limit } from "@/lib/security/rateLimit";
import { createInvite, listInvites, revokeInvite } from "@/lib/services/trips";

type Ctx = { params: Promise<{ tripId: string }> };

export const GET = withUser(async (user, _req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  return { invites: await listInvites(getDb(), user.id, tripId) };
});

/** Returns the raw token once; only its hash is stored. */
export const POST = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const { role } = z.object({ role: z.enum(["editor", "viewer"]) }).parse(await req.json());
  await limit(getDb(), "invites", user.id);
  return { token: await createInvite(getDb(), user.id, tripId, role) };
});

export const DELETE = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const inviteId = z.string().uuid().parse(new URL(req.url).searchParams.get("id"));
  await revokeInvite(getDb(), user.id, tripId, inviteId);
  return { ok: true };
});
