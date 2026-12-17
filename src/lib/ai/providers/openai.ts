import OpenAI from "openai";
import type { AiProvider, ProviderInput } from "../types";

const MAX_TOOL_ROUNDS = 8;

/**
 * OpenAI chat completions with function calling, as an alternative provider.
 * Server-side only (OPENAI_API_KEY). The model must be named in OPENAI_MODEL.
 * Not exercised against the live API in this project yet.
 */
export function createOpenAiProvider(apiKey: string, model: string): AiProvider {
  const client = new OpenAI({ apiKey });
  return {
    id: "openai",
    label: `OpenAI (${model})`,
    simulated: false,
    async respond(input: ProviderInput) {
      const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
        { role: "system", content: input.system },
        ...input.history.map((t) => ({ role: t.role, content: t.content }) as OpenAI.Chat.ChatCompletionMessageParam),
      ];
      const tools: OpenAI.Chat.ChatCompletionTool[] = input.tools.map((t) => ({
        type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema },
      }));
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const res = await client.chat.completions.create({ model, messages, tools });
        const msg = res.choices[0]?.message;
        if (!msg) break;
        const calls = (msg.tool_calls ?? []).filter((c) => c.type === "function");
        if (calls.length === 0) return msg.content ?? "";
        messages.push(msg);
        for (const call of calls) {
          let content: string;
          try {
            content = await input.runTool(call.function.name, JSON.parse(call.function.arguments || "{}"));
          } catch (e) {
            content = `Tool failed: ${(e as Error).message}`;
          }
          messages.push({ role: "tool", tool_call_id: call.id, content });
        }
      }
      return "I couldn't finish that. Please try again.";
    },
  };
}
