import type { TripState } from "@/lib/domain/types";

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ProviderInput {
  system: string;
  history: ChatTurn[];
  tools: ToolSpec[];
  /** Runs one tool and returns its result as text (JSON) for the model. */
  runTool(name: string, input: unknown): Promise<string>;
  /** Plain data for providers that do not use a model (the offline demo assistant). */
  context: { state: TripState; contextDate: string | null; locale: string };
}

export interface AiProvider {
  id: "anthropic" | "openai" | "mock";
  label: string;
  /** True for the offline demo assistant, which is a simple rule-based stand-in. */
  simulated: boolean;
  respond(input: ProviderInput): Promise<string>;
}
