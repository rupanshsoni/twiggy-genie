import type { Cart, Order, Step } from "./api";
import type { Genie, Message } from "./genie";

const STEP_LABELS: Record<string, [doing: string, done: string]> = {
  search_restaurants: ["Searching restaurants", "Searched restaurants"], get_menu: ["Reading the menu", "Read the menu"], add_to_cart: ["Putting it on your plate", "Put it on your plate"],
  update_cart_item: ["Changing your plate", "Changed your plate"], view_cart: ["Checking your plate", "Checked your plate"], preview_order: ["Checking the order", "Checked the order"],
  place_order: ["Placing the order", "Placed the order"], track_order: ["Looking up your order", "Looked up your order"], cancel_order: ["Cancelling the order", "Cancelled the order"],
  get_profile: ["Reading your profile", "Read your profile"], get_past_orders: ["Looking at past orders", "Looked at past orders"],
};
const label = (s: Step, done = true) => STEP_LABELS[s.name]?.[done ? 1 : 0] ?? s.name;

/** The tool calls behind a reply, in plain words with the real call underneath. */
export function Trace({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  const ms = steps.reduce((n, s) => n + (s.ms ?? 0), 0);
  return (
    <details className="trace">
      <summary><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1l6 5-6 5z" fill="currentColor" /></svg><span>What Genie did, {steps.length} step{steps.length === 1 ? "" : "s"}{ms > 0 && ` in ${ms} ms`}</span></summary>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={s.ok === false ? "refused" : undefined}>
            <b>{label(s)}</b>{s.summary && <span>{s.summary}</span>}
            <code>{s.name}({Object.entries(s.args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})</code>
          </li>
        ))}
      </ol>
    </details>
  );
}

function quickReplies(cart: Cart | null, order: Order | null): string[] {
  if (order) return order.status === "DELIVERED" ? [] : ["Where is my order?"];
  if (!cart?.item_count) return ["Kuch teekha, 300 ke andar", "Light, in 30 minutes"];
  if (cart.items.length === 1) return [cart.items[0]!.quantity === 1 ? "Make it two" : "Make it one", ...(cart.items[0]!.spice_level > 1 ? ["Something less spicy"] : [])];
  return [];
}

/** The current exchange, set along the edge of the plate. Everything older is one tap away. */
export function Talk({ genie, cart, order, onLog }: { genie: Genie; cart: Cart | null; order: Order | null; onLog: () => void }) {
  const { messages, busy, send } = genie;
  const last: Message | undefined = messages.at(-1);
  const asked = last?.role === "assistant" ? messages.at(-2) : undefined;
  const step = last?.steps.at(-1);
  const text = last?.role !== "user" && last?.text.trim();
  const line = text || (last?.live ? (step ? `${label(step, false)}…` : "Let me see…") : "Tell me a dish, a mood or a budget. Hinglish works too.");
  return (
    <section className="said" aria-label="Conversation">
      {messages.length > 2 && <button type="button" className="earlier" onClick={onLog}>Earlier messages</button>}
      {asked?.role === "user" && <p className="you"><span className="who">You</span>{asked.text}</p>}
      <p className={`genie ${last?.live ? "busy" : ""} ${line.length > 170 ? "long" : ""}`}><span className="who">Genie</span><span className="txt">{line}</span></p>
      <p className="sr" role="status">{!last?.live && text ? `Genie: ${text}` : ""}</p>
      {last && !last.live && <Trace key={last.id} steps={last.steps} />}
      {!busy && <div className="quick">{quickReplies(cart, order).map((q) => <button key={q} type="button" onClick={() => send(q)}>{q}</button>)}</div>}
    </section>
  );
}
