import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { acceptInvite } from "@/lib/services/trips";

export const POST = withUser(async (user, req: Request) => {
  const { token } = z.object({ token: z.string().min(10).max(200) }).parse(await req.json());
  return { tripId: await acceptInvite(getDb(), user.id, token) };
});
