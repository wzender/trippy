import { z } from "zod";
import { HttpError, withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { deleteTrip, getTrip, setArchived, tripInputSchema, updateTrip } from "@/lib/services/trips";

type Ctx = { params: Promise<{ tripId: string }> };

export const GET = withUser(async (user, _req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const trip = await getDb().asUser(user.id, (sql) => getTrip(sql, tripId));
  if (!trip) throw new HttpError(404, "Trip not found");
  return { trip };
});

export const PATCH = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const body = await req.json();
  if (typeof body.archived === "boolean") {
    await setArchived(getDb(), user.id, tripId, body.archived);
    return { ok: true };
  }
  await updateTrip(getDb(), user.id, tripId, tripInputSchema.partial().parse(body));
  return { ok: true };
});

export const DELETE = withUser(async (user, _req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  await deleteTrip(getDb(), user.id, z.string().uuid().parse(tripId));
  return { ok: true };
});
