import Anthropic from "@anthropic-ai/sdk";
import type { AiProvider, ProviderInput } from "../types";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 8;

/**
 * Claude through the official Anthropic SDK, with a manual tool loop so every
 * tool call goes through our own validated code. Server-side only: the key is
 * read from ANTHROPIC_API_KEY and never sent to the browser.
 *
 * Not exercised against the live API in this project yet (no key was provided).
 */
export function createAnthropicProvider(apiKey: string): AiProvider {
  const client = new Anthropic({ apiKey });
  return {
    id: "anthropic",
    label: `Anthropic Claude (${MODEL})`,
    simulated: false,
    async respond(input: ProviderInput) {
      const messages: Anthropic.Beta.BetaMessageParam[] = input.history.map((t) => ({ role: t.role, content: t.content }));
      const tools: Anthropic.Beta.BetaTool[] = input.tools.map((t) => ({
        name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
      }));
      const texts: string[] = [];
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const res = await client.beta.messages.create({
          model: MODEL,
          max_tokens: 16000,
          system: input.system,
          messages,
          tools,
          output_config: { effort: "medium" },
          // If a safety classifier declines, retry on a fallback model chosen by the API.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
        if (res.stop_reason === "refusal") {
          return "I can't help with that request.";
        }
        const turnText = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
        if (turnText) texts.push(turnText);
        if (res.stop_reason === "pause_turn") {
          messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
          continue;
        }
        if (res.stop_reason !== "tool_use") break;
        messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of res.content) {
          if (block.type !== "tool_use") continue;
          let content: string;
          let isError = false;
          try {
            content = await input.runTool(block.name, block.input);
          } catch (e) {
            content = `Tool failed: ${(e as Error).message}`;
            isError = true;
          }
          results.push({ type: "tool_result", tool_use_id: block.id, content, is_error: isError });
        }
        messages.push({ role: "user", content: results });
      }
      return texts.at(-1) ?? "I couldn't finish that. Please try again.";
    },
  };
}
