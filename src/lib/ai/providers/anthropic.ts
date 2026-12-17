import Anthropic from "@anthropic-ai/sdk";
import type { AiProvider, ProviderInput } from "../types";

const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 8;

export interface AnthropicProviderOptions {
  model?: string;
  /** For tests: a stand-in for the network. */
  fetch?: typeof fetch;
  maxRetries?: number;
}

/**
 * Claude through the official Anthropic SDK, with a manual tool loop so every
 * tool call goes through our own validated code. Server-side only: the key is
 * read from ANTHROPIC_API_KEY and never sent to the browser.
 *
 * The request shape and the tool loop are covered by tests against a recorded-style fake of the
 * API (tests/providers.test.ts). The owner's "Test connection" button in Settings sends one real
 * request with the real tools (src/lib/serviceChecks.ts).
 */
export function createAnthropicProvider(apiKey: string, opts: AnthropicProviderOptions = {}): AiProvider {
  const MODEL = opts.model || process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;
  const client = new Anthropic({ apiKey, ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}) });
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
