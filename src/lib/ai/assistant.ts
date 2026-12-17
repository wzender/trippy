import type { Database } from "@/lib/db";
import { loadTripState } from "@/lib/services/repo";
import { ChangeError, type ChangeSetRecord, getChangeSet } from "@/lib/services/changeSets";
import { createAnthropicProvider } from "./providers/anthropic";
import { mockProvider } from "./providers/mock";
import { createOpenAiProvider } from "./providers/openai";
import { runTool, systemPrompt, TOOL_SPECS, type ToolRunContext } from "./tools";
import type { AiProvider, ChatTurn } from "./types";

/**
 * Picks the provider from AI_PROVIDER (anthropic | openai | mock). Without a
 * matching key it falls back to the clearly labelled offline demo assistant.
 */
export function getAiProvider(): AiProvider & { fallbackReason?: string } {
  const wanted = (process.env.AI_PROVIDER ?? "").toLowerCase();
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const openaiModel = process.env.OPENAI_MODEL;
  if ((wanted === "anthropic" || (!wanted && anthropicKey)) && anthropicKey) return createAnthropicProvider(anthropicKey);
  if ((wanted === "openai" || (!wanted && openaiKey)) && openaiKey && openaiModel) return createOpenAiProvider(openaiKey, openaiModel);
  if (wanted === "anthropic") return { ...mockProvider, fallbackReason: "AI_PROVIDER is anthropic but ANTHROPIC_API_KEY is not set." };
  if (wanted === "openai") return { ...mockProvider, fallbackReason: "AI_PROVIDER is openai but OPENAI_API_KEY or OPENAI_MODEL is not set." };
  return mockProvider;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  changeSetIds: string[];
  createdAt: string;
}

export interface AssistantReply {
  conversationId: string;
  messages: AssistantMessage[];
  proposals: ChangeSetRecord[];
  provider: { id: string; label: string; simulated: boolean };
}

const HISTORY_LIMIT = 20;

export async function sendAssistantMessage(
  db: Database, userId: string, tripId: string,
  opts: { conversationId?: string | null; text: string; contextDate?: string | null; locale?: string },
): Promise<AssistantReply> {
  const text = opts.text.trim().slice(0, 4000);
  if (!text) throw new ChangeError("Message is empty");
  const provider = getAiProvider();

  // 1. Store the person's message (and create the conversation if needed).
  const { conversationId, history } = await db.asUser(userId, async (sql) => {
    const state = await loadTripState(sql, tripId);
    if (!state) throw new ChangeError("Trip not found", 404);
    let convId = opts.conversationId ?? null;
    if (convId) {
      const own = await sql.query(`select id from public.ai_conversations where id = $1 and trip_id = $2`, [convId, tripId]);
      if (own.length === 0) convId = null;
    }
    if (!convId) {
      const rows = await sql.query<{ id: string }>(
        `insert into public.ai_conversations (trip_id, user_id, title, provider) values ($1, $2, $3, $4) returning id`,
        [tripId, userId, text.slice(0, 80), provider.id]);
      convId = rows[0].id;
    }
    await sql.query(`insert into public.ai_messages (conversation_id, trip_id, role, content) values ($1, $2, 'user', $3)`, [convId, tripId, text]);
    const past = await sql.query<{ role: "user" | "assistant"; content: string }>(
      `select role, content from (select role, content, created_at from public.ai_messages where conversation_id = $1
         order by created_at desc limit $2) t order by created_at`, [convId, HISTORY_LIMIT]);
    return { conversationId: convId, history: past as ChatTurn[] };
  });

  // 2. Run the provider. Tool calls each run in their own short transaction as this user.
  const ctx: ToolRunContext = {
    db, userId, tripId, conversationId, proposalIds: [],
    loadState: async () => {
      const s = await db.asUser(userId, (sql) => loadTripState(sql, tripId));
      if (!s) throw new ChangeError("Trip not found", 404);
      return s;
    },
  };
  const state = await ctx.loadState();
  const locale = opts.locale === "he" ? "he" : "en";
  const contextDate = opts.contextDate ?? null;
  let reply: string;
  try {
    reply = await provider.respond({
      system: systemPrompt(state, contextDate, locale, ""),
      history,
      tools: TOOL_SPECS,
      runTool: (name, input) => runTool(ctx, name, input),
      context: { state, contextDate, locale },
    });
  } catch (e) {
    console.error("Assistant provider failed", e);
    reply = `The assistant service didn't respond (${(e as Error).message}). Nothing was changed.`;
  }
  if (provider.fallbackReason) reply = `${reply}\n\n(${provider.fallbackReason} Using the offline demo assistant.)`;

  // 3. Store the reply and return the conversation with any proposals.
  await db.asUser(userId, (sql) =>
    sql.query(`insert into public.ai_messages (conversation_id, trip_id, role, content, change_set_ids) values ($1, $2, 'assistant', $3, $4)`,
      [conversationId, tripId, reply || "(no reply)", ctx.proposalIds]));
  const conv = await getConversation(db, userId, tripId, conversationId);
  return { ...conv, provider: { id: provider.id, label: provider.label, simulated: provider.simulated } };
}

export async function getConversation(db: Database, userId: string, tripId: string, conversationId: string | null) {
  if (!conversationId) {
    const latest = await db.asUser(userId, (sql) =>
      sql.query<{ id: string }>(`select id from public.ai_conversations where trip_id = $1 order by created_at desc limit 1`, [tripId]));
    conversationId = latest[0]?.id ?? null;
  }
  if (!conversationId) return { conversationId: "", messages: [], proposals: [] };
  const messages = await db.asUser(userId, (sql) =>
    sql.query<{ id: string; role: "user" | "assistant"; content: string; change_set_ids: string[]; created_at: string }>(
      `select id, role, content, change_set_ids, created_at::text as created_at from public.ai_messages
       where conversation_id = $1 and trip_id = $2 order by created_at, id`, [conversationId, tripId]));
  const ids = [...new Set(messages.flatMap((m) => m.change_set_ids ?? []))];
  const proposals = (await Promise.all(ids.map((id) => getChangeSet(db, userId, tripId, id)))).filter((p): p is ChangeSetRecord => !!p);
  return {
    conversationId,
    messages: messages.map((m) => ({ id: m.id, role: m.role, content: m.content, changeSetIds: m.change_set_ids ?? [], createdAt: m.created_at })),
    proposals,
  };
}
