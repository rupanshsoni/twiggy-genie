import type { LlmConfig } from "../config.js";
import type { ToolName, ToolResult, Turn } from "./turn.js";

/** Tool-calling loop over any OpenAI-compatible chat API (Gemini, Groq, OpenRouter). */

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }

const MAX_ROUNDS = 8;
/** The model never receives place_order. Genie calls it from code after the user says yes. */
const HIDDEN_TOOLS = new Set(["place_order"]);

export class LlmUnavailable extends Error {}

async function complete(cfg: LlmConfig, messages: ChatMessage[], tools: unknown[], onText: (delta: string) => void, usage: Turn["usage"]) {
  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, messages, tools, stream: true, stream_options: { include_usage: true } }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new LlmUnavailable((err as Error).message);
  }
  if (!response.ok || !response.body) {
    throw new LlmUnavailable(`${cfg.provider} answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  }

  usage.llm_calls++;
  let content = "";
  const calls: ToolCall[] = [];
  let buffer = "";
  const decoder = new TextDecoder();
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    const chunk = JSON.parse(payload);
    if (chunk.usage) {
      usage.input_tokens += chunk.usage.prompt_tokens ?? 0;
      usage.output_tokens += chunk.usage.completion_tokens ?? 0;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      // Some providers leave out the index when they send a whole call in one chunk.
      const index = part.index ?? calls.length;
      const call = (calls[index] ??= { id: part.id ?? `call_${index}_${Date.now()}`, type: "function", function: { name: "", arguments: "" } });
      if (part.id) call.id = part.id;
      call.function.name += part.function?.name ?? "";
      call.function.arguments += part.function?.arguments ?? "";
    }
  };
  try {
    for await (const bytes of response.body) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      lines.forEach(handle);
    }
    handle(buffer);
  } catch (err) {
    throw new LlmUnavailable(`stream broke: ${(err as Error).message}`);
  }
  return { content, calls: calls.filter(Boolean) };
}

/** Drops fields the model does not need, which roughly halves the tokens of a search. */
function compact(result: ToolResult<unknown>): string {
  const drop = new Set(["distance_km", "travel_minutes", "open_hours", "price_band", "currency", "timeline", "description_withheld", "prep_minutes", "confirmation_id", "next_step"]);
  const body = result.ok ? result.data : { error: result.error };
  return JSON.stringify(body, (key, value) => (drop.has(key) || (key === "blocked_reasons" && !value?.length) ? undefined : value));
}

export async function runLlm(turn: Turn, cfg: LlmConfig, messages: ChatMessage[]): Promise<void> {
  const { tools } = await turn.client.listTools();
  const allowed = new Set(tools.map((t) => t.name).filter((name) => !HIDDEN_TOOLS.has(name)));
  const specs = tools
    .filter((t) => allowed.has(t.name))
    .map((t) => {
      // Some providers reject these JSON Schema keywords. The server validates the arguments anyway.
      const { $schema: _schema, additionalProperties: _extra, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { type: "function", function: { name: t.name, description: t.description, parameters } };
    });

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { content, calls } = await complete(cfg, messages, specs, (delta) => turn.say(delta), turn.usage);
    if (!calls.length) {
      if (!content) throw new LlmUnavailable("empty answer");
      return;
    }
    messages.push({ role: "assistant", content: content || null, tool_calls: calls });
    for (const call of calls) {
      const name = call.function.name;
      let result: ToolResult<unknown>;
      try {
        const args = JSON.parse(call.function.arguments || "{}");
        result = allowed.has(name)
          ? await turn.call(name as ToolName, args)
          : { ok: false, error: { code: "NOT_ALLOWED", message: "Only the user can place an order, by answering yes to the preview." } };
        if (name === "preview_order" && result.ok) turn.shownPreview = result.data as Turn["shownPreview"];
        if ((name === "track_order" || name === "cancel_order") && result.ok) turn.emit({ type: "order", order: result.data as never });
      } catch {
        result = { ok: false, error: { code: "INVALID_INPUT", message: "The arguments are not valid JSON." } };
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: compact(result) });
    }
  }
  if (!turn.text) turn.say("That took more steps than it should. Could you say it a bit more simply?");
}
