import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { listParticipants, removeParticipant, setParticipantRole } from "@/lib/services/trips";

type Ctx = { params: Promise<{ tripId: string }> };

export const GET = withUser(async (user, _req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  return { participants: await listParticipants(getDb(), user.id, tripId) };
});

export const PATCH = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const { userId, role } = z.object({ userId: z.string().uuid(), role: z.enum(["owner", "editor", "viewer"]) }).parse(await req.json());
  await setParticipantRole(getDb(), user.id, tripId, userId, role);
  return { ok: true };
});

export const DELETE = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const userId = z.string().uuid().parse(new URL(req.url).searchParams.get("userId"));
  await removeParticipant(getDb(), user.id, tripId, userId);
  return { ok: true };
});
