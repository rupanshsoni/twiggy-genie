import type { LlmConfig } from "../config.js";
import type { ToolName, ToolResult, Turn } from "./turn.js";

/** Tool-calling loop over OpenAI-compatible chat APIs, with backups when a provider fails. */

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Gemini signs its tool calls here and rejects the next request if the signature is missing. */
  extra_content?: unknown;
}

const MAX_ROUNDS = 8;
/** A model that has not started to answer by then is treated as down, so the next one can take over. */
const FIRST_TOKEN_MS = 8_000;
const MAX_TOKENS = 1_000;
const TOTAL_MS = 45_000;
const COOL_DOWN_MS = 60_000;
/** With many backups, waiting for each to time out would be worse than an answer from the rules engine. */
const GIVE_UP_MS = 15_000;
/** The model never receives place_order. Genie calls it from code after the user says yes. */
const HIDDEN_TOOLS = new Set(["place_order"]);

export class LlmUnavailable extends Error {}

type Usage = Turn["usage"];

async function complete(cfg: LlmConfig, messages: ChatMessage[], tools: unknown[], onText: (delta: string) => void, usage: Usage) {
  const abort = new AbortController();
  const total = setTimeout(() => abort.abort(new Error("answer took too long")), TOTAL_MS);
  const firstToken = setTimeout(() => abort.abort(new Error("no answer in time")), FIRST_TOKEN_MS);
  try {
    return await stream(cfg, messages, tools, onText, usage, abort.signal, () => clearTimeout(firstToken));
  } catch (err) {
    if (err instanceof LlmUnavailable) throw err;
    throw new LlmUnavailable(`${cfg.provider}/${cfg.model}: ${(err as Error).message}`);
  } finally {
    clearTimeout(total);
    clearTimeout(firstToken);
  }
}

async function stream(cfg: LlmConfig, messages: ChatMessage[], tools: unknown[], onText: (delta: string) => void, usage: Usage, signal: AbortSignal, started: () => void) {
  const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model: cfg.model, messages: forProvider(cfg, messages), tools, stream: true, max_tokens: MAX_TOKENS, stream_options: { include_usage: true }, ...cfg.extra }),
    signal,
  });
  if (!response.ok || !response.body) {
    throw new LlmUnavailable(`${cfg.provider}/${cfg.model} answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 200)}`);
  }

  usage.llm_calls++;
  let content = "";
  const calls: ToolCall[] = [];
  // Some providers repeat the running usage in every chunk, so only the last one counts.
  let used: { prompt_tokens?: number; completion_tokens?: number; cost?: number } = {};
  let buffer = "";
  const decoder = new TextDecoder();
  const handle = (line: string) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    const chunk = JSON.parse(payload);
    if (chunk.error) throw new LlmUnavailable(`${cfg.provider}/${cfg.model}: ${chunk.error.message ?? "error in stream"}`);
    if (chunk.usage) used = chunk.usage;
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content || delta?.tool_calls || delta?.reasoning || delta?.reasoning_content) started();
    if (delta?.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      // Some providers leave out the index when they send a whole call in one chunk.
      const index = part.index ?? calls.length;
      const call = (calls[index] ??= { id: part.id ?? `call_${index}_${Date.now()}`, type: "function", function: { name: "", arguments: "" } });
      if (part.id) call.id = part.id;
      if (part.extra_content) call.extra_content = part.extra_content;
      call.function.name += part.function?.name ?? "";
      call.function.arguments += part.function?.arguments ?? "";
    }
  };
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    lines.forEach(handle);
  }
  handle(buffer);
  const input = used.prompt_tokens ?? 0;
  const output = used.completion_tokens ?? 0;
  usage.input_tokens += input;
  usage.output_tokens += output;
  usage.cost_usd += used.cost ?? (input * cfg.priceIn + output * cfg.priceOut) / 1e6;
  if (!content && !calls.length) throw new LlmUnavailable(`${cfg.provider}/${cfg.model}: empty answer`);
  return { content, calls: calls.filter(Boolean) };
}

/**
 * Only Gemini knows `extra_content`, and it rejects calls without one. After a switch in the middle of a turn, calls made by
 * another model get Gemini's documented placeholder, and the other way round the field is removed.
 */
function forProvider(cfg: LlmConfig, messages: ChatMessage[]): ChatMessage[] {
  if (cfg.provider === "gemini") {
    const unsigned = { google: { thought_signature: "skip_thought_signature_validator" } };
    return messages.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((call) => ({ ...call, extra_content: call.extra_content ?? unsigned })) } : m));
  }
  return messages.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(({ extra_content: _signature, ...call }) => call) } : m));
}

/** Models that failed recently are tried last, so one outage does not slow down every message. */
const coolingUntil = new Map<string, number>();

async function completeWithBackups(chain: LlmConfig[], messages: ChatMessage[], tools: unknown[], turn: Turn) {
  const cooling = (cfg: LlmConfig) => (coolingUntil.get(`${cfg.provider}/${cfg.model}`) ?? 0) > Date.now();
  const order = [...chain.filter((c) => !cooling(c)), ...chain.filter(cooling)];
  let failure = new LlmUnavailable("no model configured");
  const started = Date.now();
  for (const cfg of order) {
    if (Date.now() - started > GIVE_UP_MS) break;
    const name = `${cfg.provider}/${cfg.model}`;
    let spoke = false;
    try {
      const answer = await complete(cfg, messages, tools, (delta) => { spoke = true; turn.say(delta); }, turn.usage);
      coolingUntil.delete(name);
      turn.usage.model = name;
      return answer;
    } catch (err) {
      if (!(err instanceof LlmUnavailable)) throw err;
      failure = err;
      coolingUntil.set(name, Date.now() + COOL_DOWN_MS);
      console.warn("Model failed:", err.message);
      // The user has already read half an answer. A second model would repeat it.
      if (spoke) break;
    }
  }
  throw failure;
}

const NOT_FOR_THE_MODEL = new Set([
  "distance_km", "travel_minutes", "open_hours", "price_band", "currency", "timeline", "prep_minutes", "confirmation_id", "next_step",
  "description", "description_withheld", "applied", "match_count", "jain_friendly", "expires_at", "city",
]);

/** Leaves out what the model does not need. That makes answers faster, and restaurant descriptions never reach the model. */
function compact(result: ToolResult<unknown>): string {
  return JSON.stringify(result.ok ? result.data : { error: result.error }, (key, value) => {
    if (NOT_FOR_THE_MODEL.has(key)) return undefined;
    if ((key === "blocked_reasons" && !value?.length) || (key === "orderable" && value === true)) return undefined;
    if (key === "blocked_matches") return value.slice(0, 3);
    if (key === "matching_dishes") return value.slice(0, 3);
    return value;
  });
}

/** `namedFood` is false when the user only gave limits or a taste. A cuisine is then the model's own guess and would hide good matches. */
export async function runLlm(turn: Turn, chain: LlmConfig[], messages: ChatMessage[], namedFood = true): Promise<void> {
  const { tools } = await turn.client.listTools();
  const allowed = new Set(tools.map((t) => t.name).filter((name) => !HIDDEN_TOOLS.has(name)));
  const specs = tools
    .filter((t) => allowed.has(t.name))
    .map((t) => {
      // Some providers reject these JSON Schema keywords. The server validates the arguments anyway.
      const { $schema: _schema, additionalProperties: _extra, ...parameters } = t.inputSchema as Record<string, unknown>;
      return { type: "function", function: { name: t.name, description: t.description, parameters } };
    });

  let nudged = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (turn.text && !/\s$/.test(turn.text)) turn.say(" ");
    const { content, calls } = await completeWithBackups(chain, messages, specs, turn);
    if (!calls.length) {
      // Some models announce a step ("let me check your cart") and stop. Ask once for the step itself.
      if (nudged || !/\b(let me|i'll|i will|i need to)\s+(\w+\s+)?(check|look|find|search|see|get)\b/i.test(content.replaceAll("’", "'"))) return;
      nudged = true;
      messages.push({ role: "assistant", content }, { role: "user", content: "(Do that now with a tool, then answer.)" });
      continue;
    }
    messages.push({ role: "assistant", content: content || null, tool_calls: calls });
    for (const call of calls) {
      const name = call.function.name;
      let result: ToolResult<unknown>;
      try {
        const args = JSON.parse(call.function.arguments || "{}");
        if (name === "search_restaurants" && !namedFood) delete args.cuisine;
        result = allowed.has(name)
          ? await turn.call(name as ToolName, name === "search_restaurants" ? { limit: 5, ...args } : args)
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
