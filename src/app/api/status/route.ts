import { z } from "zod";
import { HttpError, withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { limit } from "@/lib/security/rateLimit";
import { runServiceCheck } from "@/lib/serviceChecks";
import { getServiceStatus } from "@/lib/status";

export const maxDuration = 120;

export const GET = withUser(async (user) => ({ ...(await getServiceStatus()), canRunChecks: user.isAdmin }));

/** The owner's "Test connection": one small real request to the assistant or maps service. */
export const POST = withUser(async (user, req: Request) => {
  if (!user.isAdmin) throw new HttpError(403, "Only the owner of this trippy. can run connection tests");
  const { service } = z.object({ service: z.enum(["ai", "maps"]) }).parse(await req.json());
  await limit(getDb(), "serviceCheck", user.id);
  return runServiceCheck(getDb(), service, user.id);
});
