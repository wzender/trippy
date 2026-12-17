import { z } from "zod";
import { withUser } from "@/lib/auth/api";
import { getDb } from "@/lib/db";
import { getAiProvider, getConversation, sendAssistantMessage } from "@/lib/ai/assistant";
import { limit } from "@/lib/security/rateLimit";

/** The assistant can take a while on a hard question. */
export const maxDuration = 300;

type Ctx = { params: Promise<{ tripId: string }> };

export const GET = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const id = new URL(req.url).searchParams.get("conversationId");
  const p = getAiProvider();
  return { ...(await getConversation(getDb(), user.id, tripId, id)), provider: { id: p.id, label: p.label, simulated: p.simulated } };
});

export const POST = withUser(async (user, req: Request, ctx: Ctx) => {
  const { tripId } = await ctx.params;
  const body = z.object({
    text: z.string().min(1).max(4000),
    conversationId: z.string().uuid().nullish(),
    contextDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    locale: z.string().max(5).optional(),
  }).parse(await req.json());
  // Each message costs money with a real AI provider, so it is limited per person.
  if (!getAiProvider().simulated) await limit(getDb(), "assistant", user.id);
  return sendAssistantMessage(getDb(), user.id, tripId, body);
});
