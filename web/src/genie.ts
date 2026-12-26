import { useCallback, useEffect, useRef, useState } from "react";
import { type Card, type ChatEvent, type Step, api, streamChat } from "./api";
import { type VoiceLang, speak } from "./voice";

export interface Message { id: number; role: "user" | "assistant" | "update"; text: string; steps: Step[]; cards: Card[]; live?: boolean }
let nextId = 1;
const make = (role: Message["role"], text = "", extra: Partial<Message> = {}): Message => ({ id: nextId++, role, text, steps: [], cards: [], ...extra });

/** Buttons send short codes. After a reload the history shows what the button said, not the code. */
function asShown(content: string, before: Card[] = []) {
  if (content === "checkout") return "Review my order";
  const options = before.findLast((c) => c.type === "options");
  const picked = options?.type === "options" && /^\d$/.test(content) ? options.options[Number(content) - 1] : undefined;
  return picked ? `${picked.name} from ${picked.restaurant}` : content;
}

/** The conversation with Genie: history, sending, and streaming each reply. `onCard` lets the page react at once. */
export function useGenie(onCard: (card: Card) => void) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [lang, setLang] = useState<VoiceLang>("en-IN");
  const [aloud, setAloud] = useState(false);
  const conversation = useRef<string | null>(null);
  const sending = useRef(false);

  useEffect(() => {
    api<{ conversation_id: string | null; messages: Array<{ role: "user" | "assistant"; content: string; trace: Step[]; cards: Card[] }> }>("GET", "/chat").then((r) => {
      conversation.current ??= r.conversation_id;
      setMessages((now) => [...r.messages.map((m, i) => make(m.role, m.role === "user" ? asShown(m.content, r.messages[i - 1]?.cards) : m.content, { steps: m.trace, cards: m.cards })), ...now]);
    }, () => {});
  }, []);

  const note = useCallback((text: string) => setMessages((list) => [...list, make("update", text)]), []);

  const send = useCallback(async (text: string, { shown = text, spoken: talk = false } = {}) => {
    if (sending.current || !text.trim()) return;
    sending.current = true;
    setBusy(true);
    if (talk) setAloud(true); // Talking to Genie turns spoken replies on.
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
        case "options": case "preview": case "order":
          if (event.type === "options") spoken += ` ${event.options.map((o, i) => `${i + 1}, ${o.name}, ₹${o.price}.`).join(" ")}`;
          onCard(event);
          return patch((m) => ({ ...m, cards: [...m.cards, event] }));
        case "error": return patch((m) => ({ ...m, text: event.message }));
        case "done": conversation.current = event.conversation_id;
      }
    };
    try {
      await streamChat(text, conversation.current, onEvent);
      if (aloud || talk) speak(spoken, lang);
    } catch (err) {
      patch((m) => ({ ...m, text: m.text || (err as Error).message }));
    } finally {
      patch((m) => ({ ...m, live: false, text: m.text || "Sorry, that reply did not arrive. Please try again." }));
      sending.current = false;
      setBusy(false);
    }
  }, [aloud, lang, onCard]);

  return { messages, busy, send, note, lang, setLang, aloud, setAloud };
}
export type Genie = ReturnType<typeof useGenie>;
