export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export interface Profile { diet: Diet; allergens: string[]; city: string; address: string; budget: number | null }
export interface User { id: string; name: string; email: string | null; kind: string }
export interface Meta { areas: Record<string, string[]>; allergens: string[]; mcp_url: string; genie: { name: string; model: string | null } }
export interface CartItem { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: "veg" | "egg" | "nonveg"; spice_level: number; added_by: string | null }
export const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
export interface Cart {
  restaurant: { id: string; name: string } | null;
  items: CartItem[]; item_count: number; total: number; eta_minutes: number | null; budget: number | null; over_budget: boolean;
}
export interface Order {
  order_id: string; status: string; restaurant: { id: string; name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number }>;
  total: number; delivery_address: string; eta_minutes: number; can_cancel: boolean; placed_at: string;
}
export interface Option { dish_id: string; name: string; restaurant: string; price: number; eta_minutes: number; spice_level: number; rating: number; veg_type?: "veg" | "egg" | "nonveg" }
export interface Preview { confirmation_id: string; cart: Cart; delivery_address: string; warnings: string[] }
export interface Step { id?: number; name: string; args: Record<string, unknown>; ok?: boolean; summary?: string; ms?: number }
export type Card = { type: "preview"; preview: Preview; second: boolean } | { type: "options"; options: Option[] } | { type: "order"; order: Order };
export type ChatEvent =
  | Card
  | { type: "tool_start"; id: number; name: string; args: Record<string, unknown> }
  | { type: "tool_end"; id: number; ok: boolean; summary: string; ms: number }
  | { type: "text"; delta: string }
  | { type: "retract" }
  | { type: "done"; conversation_id: string; engine: string; fallback: boolean; latency_ms: number }
  | { type: "error"; message: string };
export interface MenuDish { id: string; name: string; price: number; veg_type: "veg" | "egg" | "nonveg"; spice_level: number; allergens: string[]; rating: number; orderable: boolean }
export interface Suggestions { title: string; picks: Array<{ dish_id: string; dish: string; price: number; restaurant: string; eta_minutes: number; prompt: string }>; usual: { restaurant: { name: string }; dishes: Array<{ name: string }> } | null }

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach Twiggy. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? "Something went wrong. Please try again.");
  return data as T;
}

/** Sends one message and hands over each streamed event as it arrives. */
export async function streamChat(message: string, conversationId: string | null, onEvent: (event: ChatEvent) => void) {
  const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, conversation_id: conversationId }) });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.message ?? "Genie is not answering. Please try again.");
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith("data: ")) onEvent(JSON.parse(part.slice(6)));
  }
}

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const allergenLabel = (a: string) => a.replace("_", " ");
