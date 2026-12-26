import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { z } from "zod";
import type * as S from "../mcp/schemas.js";
import { createMcpServer } from "../mcp/server.js";
import type { Services } from "../services/index.js";

export type SearchResult = z.infer<typeof S.searchResult>;
export type MenuResult = z.infer<typeof S.menuResult>;
export type CartView = z.infer<typeof S.cart>;
export type Preview = z.infer<typeof S.previewResult>;
export type OrderView = z.infer<typeof S.order>;
export type History = z.infer<typeof S.historyResult>;

interface ToolOutputs {
  search_restaurants: SearchResult;
  get_menu: MenuResult;
  add_to_cart: CartView;
  update_cart_item: CartView;
  view_cart: CartView;
  preview_order: Preview;
  place_order: OrderView;
  track_order: OrderView;
  cancel_order: OrderView;
  get_profile: z.infer<typeof S.profileResult>;
  get_past_orders: History;
}
export type ToolName = keyof ToolOutputs;

export interface ToolError { code: string; message: string; [detail: string]: unknown }
export type ToolResult<T> = { ok: true; data: T } | { ok: false; error: ToolError };

export interface Option { dish_id: string; name: string; restaurant: string; price: number; eta_minutes: number; spice_level: number; rating: number; veg_type: "veg" | "egg" | "nonveg" }

/** What Genie remembers between messages. Stored as JSON with the conversation. */
export interface AgentState {
  /** A preview the user has seen and not answered yet. Only this can turn into an order. */
  preview: { confirmation_id: string; second: boolean } | null;
  /** Limit for the whole order that the user stated in chat. */
  maxTotal: number | null;
  /** The last preview broke maxTotal and the user was asked whether to go above it. */
  askedToRaiseLimit: boolean;
  /** Allergens the user stated in chat, on top of the profile. */
  avoid: string[];
  options: Option[];
  optionQuantity: number;
  lastDishId: string | null;
  /** Text of a vague request that is waiting for the answer to one clarifying question. */
  clarifying: string | null;
}

export const emptyState = (): AgentState => ({
  preview: null, maxTotal: null, askedToRaiseLimit: false, avoid: [], options: [], optionQuantity: 1, lastDishId: null, clarifying: null,
});

export type AgentEvent =
  | { type: "tool_start"; id: number; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: number; ok: boolean; summary: string; ms: number }
  | { type: "text"; delta: string }
  /** The text so far was wrong and is taken back. The corrected answer follows. */
  | { type: "retract" }
  | { type: "preview"; preview: Preview; second: boolean }
  | { type: "options"; options: Option[] }
  | { type: "order"; order: OrderView };

export interface TraceEntry { name: string; args: Record<string, unknown>; ok: boolean; summary: string; ms: number }

const MUTATING = new Set<string>(["add_to_cart", "update_cart_item"]);

function summarize(name: string, result: ToolResult<any>): string {
  if (!result.ok) return `${result.error.code}: ${result.error.message}`;
  const d = result.data;
  switch (name) {
    case "search_restaurants":
      return `${d.total_matches} restaurants match${d.blocked_matches.length ? `, ${d.blocked_matches.length} dishes blocked as unsafe` : ""}`;
    case "get_menu": return `${d.dishes.length} dishes from ${d.restaurant.name}`;
    case "add_to_cart": case "update_cart_item": case "view_cart": return d.item_count ? `${d.item_count} in cart, ₹${d.total}` : "Cart is empty";
    case "preview_order": return `₹${d.cart.total}, confirmation id issued`;
    case "place_order": return `${d.order_id} placed`;
    case "track_order": case "cancel_order": return `${d.order_id} is ${d.status}`;
    case "get_past_orders": return d.usual ? `Usual: ${d.usual.restaurant.name}` : "No past orders";
    default: return "Done";
  }
}

/**
 * One user message being answered. Wraps the same MCP server that outside assistants use and adds the rules that belong
 * to the conversation: stated limits and allergies are attached to every call, and any cart change voids the preview.
 */
export class Turn {
  readonly trace: TraceEntry[] = [];
  readonly usage = { input_tokens: 0, output_tokens: 0, llm_calls: 0, cost_usd: 0, model: null as string | null };
  /** Structured parts of the reply, kept so a page reload shows them again. */
  readonly cards: AgentEvent[] = [];
  text = "";
  /** Only what the model wrote. Previews and receipts written by code stay out of its history, or it starts to imitate them. */
  modelText: string | null = null;
  cartChanged = false;
  /** Some cart call succeeded, including one that emptied the cart. */
  mutated = false;
  order: OrderView | null = null;
  shownPreview: Preview | null = null;
  /** The last search of this message that found dishes, and the first one that found none. */
  found: SearchResult | null = null;
  missed: SearchResult | null = null;

  private constructor(
    readonly state: AgentState,
    readonly client: Client,
    private readonly send: (event: AgentEvent) => void,
  ) {}

  emit(event: AgentEvent) {
    if (event.type === "preview" || event.type === "options" || event.type === "order") this.cards.push(event);
    this.send(event);
  }

  static async open(services: Services, userId: string, state: AgentState, emit: (event: AgentEvent) => void) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "genie", version: "1.0.0" });
    await createMcpServer(services, userId).connect(serverSide);
    await client.connect(clientSide);
    return new Turn(state, client, emit);
  }

  close = () => this.client.close();

  say(delta: string) {
    this.text += delta;
    this.emit({ type: "text", delta });
  }

  retract() {
    this.text = "";
    this.emit({ type: "retract" });
  }

  async call<N extends ToolName>(name: N, input: Record<string, unknown> = {}): Promise<ToolResult<ToolOutputs[N]>> {
    const args = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== null));
    if (this.state.avoid.length && (name === "search_restaurants" || name === "add_to_cart" || name === "preview_order")) {
      args.exclude_allergens = [...new Set([...((args.exclude_allergens as string[]) ?? []), ...this.state.avoid])];
    }
    if (name === "preview_order" && this.state.maxTotal !== null) {
      args.max_total = Math.min(Number(args.max_total ?? Infinity), this.state.maxTotal);
    }

    const id = this.trace.length;
    const started = performance.now();
    this.emit({ type: "tool_start", id, name, args });
    const entry: TraceEntry = { name, args, ok: false, summary: "", ms: 0 };
    this.trace.push(entry);

    const raw = await this.client.callTool({ name, arguments: args });
    const text = (raw.content as Array<{ text?: string }>)[0]?.text ?? "";
    const result: ToolResult<ToolOutputs[N]> = raw.isError
      ? { ok: false, error: parseError(text) }
      : { ok: true, data: raw.structuredContent as ToolOutputs[N] };

    entry.ok = result.ok;
    entry.ms = Math.round(performance.now() - started);
    entry.summary = summarize(name, result);
    this.emit({ type: "tool_end", id, ok: entry.ok, summary: entry.summary, ms: entry.ms });

    if (!result.ok) result.error.message = result.error.message.replaceAll("this user", "you");
    if (result.ok && name === "search_restaurants") {
      const search = result.data as SearchResult;
      if (search.restaurants.length) this.found = search;
      else this.missed ??= search;
      for (const b of search.blocked_matches) b.reason = b.reason.replaceAll("this user", "you");
    }
    if (result.ok && MUTATING.has(name)) {
      this.mutated = true;
      this.cartChanged = (result.data as CartView).item_count > 0;
      this.state.preview = null;
      this.state.askedToRaiseLimit = false;
      const dishId = String(args.dish_id).toUpperCase();
      if (args.quantity !== 0) this.state.lastDishId = dishId;
      else if (this.state.lastDishId === dishId) this.state.lastDishId = null;
    }
    return result;
  }
}

function parseError(text: string): ToolError {
  try {
    return JSON.parse(text).error ?? { code: "INVALID_INPUT", message: text };
  } catch {
    return { code: "INVALID_INPUT", message: text };
  }
}
