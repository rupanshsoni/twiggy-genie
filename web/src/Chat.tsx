import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { type Card, type ChatEvent, type Step, type Suggestions, api, rupees, streamChat } from "./api";
import type { LiveUpdate, Session } from "./App";
import { stageLabel } from "./CartPanel";
import { FoodMark, Spice } from "./parts";
import { type VoiceLang, speak, useDictation } from "./voice";

interface Message { id: number; role: "user" | "assistant" | "update"; text: string; steps: Step[]; cards: Card[]; live?: boolean }
let nextId = 1;
const make = (role: Message["role"], text = "", extra: Partial<Message> = {}): Message => ({ id: nextId++, role, text, steps: [], cards: [], ...extra });

const STEP_LABELS: Record<string, string> = {
  search_restaurants: "Searched restaurants", get_menu: "Read the menu", add_to_cart: "Added to cart", update_cart_item: "Changed the cart",
  view_cart: "Checked the cart", preview_order: "Prepared the preview", place_order: "Placed the order", track_order: "Checked the order",
  cancel_order: "Cancelled the order", get_profile: "Read your profile", get_past_orders: "Looked at past orders",
};

function Trace({ steps, live }: { steps: Step[]; live?: boolean }) {
  if (!steps.length) return null;
  const ms = steps.reduce((n, s) => n + (s.ms ?? 0), 0);
  return (
    <details className="trace">
      <summary>{live ? `${STEP_LABELS[steps.at(-1)!.name] ?? steps.at(-1)!.name}…` : `${steps.length} step${steps.length === 1 ? "" : "s"}, ${ms} ms`}</summary>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={s.ok === false ? "refused" : ""}>
            <strong>{STEP_LABELS[s.name] ?? s.name}</strong> <code>{s.name}({Object.entries(s.args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")})</code>
            {s.summary && <span>{s.summary}</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}

function CardView({ card, active, send }: { card: Card; active: boolean; send: (text: string, shown?: string) => void }) {
  if (card.type === "options") {
    return (
      <ul className="options">
        {card.options.map((o, i) => (
          <li key={o.dish_id}>
            <button disabled={!active} onClick={() => send(String(i + 1), `${o.name} from ${o.restaurant}`)}>
              <strong>{o.name}</strong>
              <span>{o.restaurant}, rated {o.rating}</span>
              <span>{rupees(o.price)}, {o.eta_minutes} min, <Spice level={o.spice_level} /></span>
            </button>
          </li>
        ))}
      </ul>
    );
  }
  if (card.type === "preview") {
    const { cart, delivery_address } = card.preview;
    return (
      <div className="bill">
        <h3>{cart.restaurant!.name}</h3>
        <ul>
          {cart.items.map((i) => (
            <li key={i.dish_id + i.added_by}><FoodMark type={i.veg_type} /><span>{i.quantity} × {i.name}{i.added_by && ` (${i.added_by})`}</span><span>{rupees(i.line_total)}</span></li>
          ))}
        </ul>
        <p className="total"><span>Total</span><span>{rupees(cart.total)}</span></p>
        <p className="muted">About {cart.eta_minutes} min to {delivery_address}</p>
        {active && <ConfirmButtons send={send} />}
      </div>
    );
  }
  return null;
}

const ConfirmButtons = ({ send }: { send: (text: string) => void }) => (
  <div className="confirm">
    <button className="primary" onClick={() => send("Yes")}>Yes, order it</button>
    <button className="quiet" onClick={() => send("No")}>Not now</button>
  </div>
);

export function Chat({ session, update, request }: { session: Session; update: LiveUpdate | null; request: { text: string; at: number } | null }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [lang, setLang] = useState<VoiceLang>("en-IN");
  const [aloud, setAloud] = useState(false);
  const conversation = useRef<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const sending = useRef(false);

  useEffect(() => {
    api<{ conversation_id: string | null; messages: Array<{ role: "user" | "assistant"; content: string; trace: Step[]; cards: Card[] }> }>("GET", "/chat").then((r) => {
      conversation.current = r.conversation_id;
      setMessages(r.messages.map((m) => make(m.role, m.content, { steps: m.trace, cards: m.cards })));
    }, () => {});
  }, []);
  useEffect(() => {
    api<Suggestions>("GET", "/suggestions").then(setSuggestions, () => {});
  }, [session.profile]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  // Live order tracking, pushed by the server. The reply to "yes" already says PLACED.
  useEffect(() => {
    if (!update || update.status === "PLACED") return;
    const text = update.status === "CANCELLED" ? `Order from ${update.restaurant} is cancelled.` : `${update.restaurant}: ${stageLabel(update.status).toLowerCase()}.`;
    setMessages((list) => [...list, make("update", text)]);
  }, [update]);

  const send = useCallback(async (text: string, shown = text) => {
    if (sending.current || !text.trim()) return;
    sending.current = true;
    setBusy(true);
    setDraft("");
    const reply = make("assistant", "", { live: true });
    setMessages((list) => [...list, make("user", shown), reply]);
    const patch = (fn: (m: Message) => Message) => setMessages((list) => list.map((m) => (m.id === reply.id ? fn(m) : m)));
    let spoken = "";
    const onEvent = (event: ChatEvent) => {
      switch (event.type) {
        case "text": spoken += event.delta; return patch((m) => ({ ...m, text: m.text + event.delta }));
        case "retract": spoken = ""; return patch((m) => ({ ...m, text: "" }));
        case "tool_start": return patch((m) => ({ ...m, steps: [...m.steps, event] }));
        case "tool_end": return patch((m) => ({ ...m, steps: m.steps.map((s) => (s.id === event.id ? { ...s, ok: event.ok, summary: event.summary, ms: event.ms } : s)) }));
        case "options":
          spoken += ` ${event.options.map((o, i) => `${i + 1}, ${o.name}, ₹${o.price}.`).join(" ")}`;
          return patch((m) => ({ ...m, cards: [...m.cards, event] }));
        case "preview": case "order": return patch((m) => ({ ...m, cards: [...m.cards, event] }));
        case "error": return patch((m) => ({ ...m, text: event.message }));
        case "done": conversation.current = event.conversation_id;
      }
    };
    try {
      await streamChat(text, conversation.current, onEvent);
      if (aloud) speak(spoken, lang);
    } catch (err) {
      patch((m) => ({ ...m, text: m.text || (err as Error).message }));
    } finally {
      patch((m) => ({ ...m, live: false }));
      sending.current = false;
      setBusy(false);
    }
  }, [aloud, lang]);

  useEffect(() => {
    if (request) void send(request.text, "Review my order");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  // Talking to Genie turns spoken replies on.
  const onSpoken = useCallback((text: string) => { setAloud(true); void send(text); }, [send]);
  const voice = useDictation(lang, setDraft, onSpoken);
  const lastReply = messages.findLast((m) => m.role === "assistant");

  return (
    <main className="chat">
      <div className="messages" role="log" aria-live="polite">
        {!messages.length && suggestions && (
          <section className="start">
            <h1>{suggestions.title}</h1>
            <p>Tell me a dish, a mood or a budget. Hinglish works too.</p>
            <div className="picks">
              {suggestions.usual && <button onClick={() => send("My usual please")}><strong>Your usual</strong><span>{suggestions.usual.dishes.map((d) => d.name).join(", ")} from {suggestions.usual.restaurant.name}</span></button>}
              {suggestions.picks.map((p) => (
                <button key={p.dish_id} onClick={() => send(p.prompt)}><strong>{p.dish}</strong><span>{p.restaurant}, {rupees(p.price)}, {p.eta_minutes} min</span></button>
              ))}
              <button onClick={() => send("Kuch teekha khilao, 300 ke andar")}><strong>"Kuch teekha khilao, 300 ke andar"</strong><span>Something spicy, up to ₹300</span></button>
            </div>
          </section>
        )}
        {messages.map((m) => {
          if (m.role === "user") return <p key={m.id} className="bubble">{m.text}</p>;
          if (m.role === "update") return <p key={m.id} className="update">{m.text}</p>;
          const active = m === lastReply && !busy;
          const asksAgain = active && !m.cards.some((c) => c.type === "preview") && /say yes again|shall i go above it/i.test(m.text);
          return (
            <Fragment key={m.id}>
              <div className="reply">
                <Trace steps={m.steps} live={m.live} />
                {m.text.trim() ? <p>{m.text.trim()}</p> : m.live && !m.steps.length && <p className="muted">Thinking…</p>}
                {m.cards.toSorted((a, b) => Number(a.type === "options") - Number(b.type === "options")).map((card, i) => <CardView key={i} card={card} active={active} send={send} />)}
                {asksAgain && <ConfirmButtons send={send} />}
              </div>
            </Fragment>
          );
        })}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(draft); }}>
        {voice.error && <p className="error" role="alert">{voice.error}</p>}
        <div className="composer-row">
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} aria-label="Message to Genie" placeholder={voice.listening ? "Listening…" : "Message Genie"} autoFocus />
          {voice.supported && <button type="button" className={voice.listening ? "mic on" : "mic"} aria-pressed={voice.listening} onClick={voice.toggle} disabled={busy}>{voice.listening ? "Stop" : "Speak"}</button>}
          <button className="primary" disabled={busy || !draft.trim()}>Send</button>
        </div>
        <div className="composer-options">
          <label><input type="checkbox" checked={aloud} onChange={(e) => { setAloud(e.target.checked); if (!e.target.checked) speechSynthesis?.cancel(); }} /> Read replies aloud</label>
          <label>Voice <select value={lang} onChange={(e) => setLang(e.target.value as VoiceLang)}><option value="en-IN">English / Hinglish</option><option value="hi-IN">हिन्दी</option></select></label>
        </div>
      </form>
    </main>
  );
}
