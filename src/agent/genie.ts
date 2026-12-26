import { randomUUID } from "node:crypto";
import type { LlmConfig } from "../config.js";
import { allergensMentioned } from "../domain/allergens.js";
import { AppError } from "../domain/errors.js";
import { tokenize } from "../services/catalog.js";
import type { Services } from "../services/index.js";
import { isNo, isYes, moneyLimit, parseChoice, parseCommand, parseEdit, parseFoodRequest } from "./language.js";
import { LlmUnavailable, runLlm, type ChatMessage } from "./llm.js";
import { systemPrompt } from "./prompt.js";
import { noMatch, offer, runRules, toOptions } from "./rules.js";
import { type AgentEvent, type AgentState, type Preview, type TraceEntry, Turn, emptyState } from "./turn.js";

export interface TurnSummary {
  conversation_id: string;
  engine: "rules" | "llm";
  /** Set when the model failed and the rules engine answered instead. */
  fallback: boolean;
  tool_calls: number;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  /** The model that wrote the last answer. Null when code or the rules engine answered. */
  model: string | null;
}

/** "I swapped it", "removed", "add kar diya". */
const CLAIMS_CHANGE = /\b(added|updated|swapped|switched|removed|replaced|changed|emptied|cleared)\b|\bcart\b.{0,12}\bnow\b|\b(add|hata|badal|update|remove|change) kar di/i;

/** "I searched, but nothing fits", "couldn't find it", "nahi mila". */
const CLAIMS_NOTHING = /\b(i (have )?(searched|checked|looked)|nothing|none of|(can.?t|cannot|couldn.?t|could not|don.?t|do not) (find|see|have)|nah(i|in)|not (available|sold))\b/i;

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export type Genie = ReturnType<typeof createGenie>;

/**
 * Runs one chat message. The order of the steps is the safety argument:
 *  1. Code reads limits and allergies from the message and attaches them to every tool call.
 *  2. Code decides whether the message is a yes to a preview the user has already seen. Only this path places orders.
 *  3. Otherwise an engine (model or rules) searches and edits the cart.
 *  4. If the cart changed, code shows a fresh preview. The engine cannot skip it.
 */
export function createGenie(services: Services, llm: LlmConfig[]) {
  const { db, auth, catalog } = services;
  const busy = new Set<string>();

  async function load(userId: string, conversationId?: string) {
    if (conversationId) {
      const [row] = await db.query<{ id: string; state: AgentState }>("SELECT id, state FROM conversations WHERE id = $1 AND user_id = $2", [conversationId, userId]);
      if (!row) throw new AppError("NOT_FOUND", "This conversation does not exist.");
      return { id: row.id, state: { ...emptyState(), ...row.state } };
    }
    const id = randomUUID();
    await db.query("INSERT INTO conversations (id, user_id) VALUES ($1,$2)", [id, userId]);
    return { id, state: emptyState() };
  }

  /** Calls preview_order and shows it, or explains why it is not possible. */
  async function showPreview(turn: Turn, existing?: Preview) {
    let preview = existing;
    if (!preview) {
      const result = await turn.call("preview_order");
      if (!result.ok) {
        if (result.error.code === "CART_EMPTY") return;
        if (result.error.code === "BUDGET_EXCEEDED") {
          turn.state.askedToRaiseLimit = true;
          turn.say(`\n\nThat comes to ${rupees(Number(result.error.total))}, above your ${rupees(turn.state.maxTotal!)} limit. Shall I go above it?`);
        } else turn.say(`\n\n${result.error.message}`);
        return;
      }
      preview = result.data;
    }
    turn.state.preview = { confirmation_id: preview.confirmation_id, second: false };
    turn.emit({ type: "preview", preview, second: false });
    const items = preview.cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
    const warning = preview.warnings.length ? ` Heads-up: ${preview.warnings.join(" ").replaceAll("the user's", "your")}` : "";
    turn.say(`\n\n${items} from ${preview.cart.restaurant!.name}: ${rupees(preview.cart.total)}, about ${preview.cart.eta_minutes} min to ${preview.delivery_address}.${warning} Shall I order it? Say yes to confirm.`);
  }

  async function placeOrder(turn: Turn) {
    const { confirmation_id } = turn.state.preview!;
    turn.state.preview = null;
    const placed = await turn.call("place_order", { confirmation_id });
    if (placed.ok) {
      turn.order = placed.data;
      Object.assign(turn.state, { ...emptyState(), avoid: turn.state.avoid });
      turn.emit({ type: "order", order: placed.data });
      turn.say(`Ordered! ${placed.data.order_id} from ${placed.data.restaurant.name}, ${rupees(placed.data.total)}. It should reach you in about ${placed.data.eta_minutes} minutes. I'll post updates here.`);
      return;
    }
    const { code, message, ...details } = placed.error;
    if (code === "SECOND_CONFIRMATION_REQUIRED") {
      turn.state.preview = { confirmation_id: String(details.confirmation_id), second: true };
      const reasons = (details.reasons as string[]).join(" ").replaceAll("the user's", "your");
      turn.say(`One more check, because this is a big order. ${reasons} Nothing is ordered yet. Say yes again to place it, or no to stop.`);
      return;
    }
    if (code === "CONFIRMATION_EXPIRED" || code === "CART_CHANGED" || code === "CONFIRMATION_USED") {
      turn.say(code === "CART_CHANGED" ? "Your cart changed since the preview, so here it is again." : "That preview expired, so here it is again.");
      await showPreview(turn);
      return;
    }
    turn.say(message);
  }

  /** Earlier messages with the tool calls that were really made, so the model sees that changes happen through tools. */
  async function history(conversationId: string): Promise<ChatMessage[]> {
    const rows = await db.query<{ id: number; role: "user" | "assistant"; content: string; extras: { trace?: TraceEntry[]; model_text?: string | null } }>(
      "SELECT id, role, content, extras FROM (SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 12) recent ORDER BY id",
      [conversationId],
    );
    return rows.flatMap((m): ChatMessage[] => {
      const answer: ChatMessage = { role: m.role, content: m.extras.model_text || m.content };
      const steps = (m.extras.trace ?? []).filter((t) => t.name !== "place_order");
      if (m.role === "user" || !steps.length) return [answer];
      const id = (i: number) => `past_${m.id}_${i}`;
      return [
        {
          role: "assistant", content: null,
          tool_calls: steps.map((t, i) => ({
            id: id(i), type: "function", function: { name: t.name, arguments: JSON.stringify(t.args) },
          })),
        },
        ...steps.map((t, i): ChatMessage => ({ role: "tool", tool_call_id: id(i), content: t.summary })),
        answer,
      ];
    });
  }

  /**
   * The model describes dishes in prose. When it leaves the cart alone, code turns what it found into cards the user can
   * tap, so an answer never ends without a next step. If nothing was found, code looks for safe alternatives.
   */
  async function showOptions(turn: Turn, message: string) {
    if (turn.cartChanged || turn.shownPreview) return;
    turn.state.options = [];
    const request = parseFoodRequest(message, catalog.vocabulary);
    // Some models refuse from memory ("that contains egg") without a search. Look it up, so alternatives can be offered.
    if (!turn.found && !turn.missed && tokenize(request.query).some((word) => catalog.vocabulary.has(word)) && /contain|allerg|can.t|cannot|couldn.t|avoid/i.test(turn.text)) {
      await turn.call("search_restaurants", { query: request.query, limit: 5 });
    }
    if (!turn.found) {
      // The reason for a refusal must not depend on the model remembering to give it.
      const explained = !turn.missed?.blocked_matches.length || /contain|allerg|avoid|diet|vegetarian|jain/i.test(turn.text);
      if (!explained) turn.say(" ");
      if (turn.missed) await noMatch(turn, request, turn.missed, explained);
      return;
    }
    const { quantity } = request;
    const limit = turn.state.maxTotal ?? Infinity;
    const all = toOptions(turn.found, 3).filter((o) => o.price * quantity <= limit);
    const named = all.filter((o) => turn.text.includes(o.name));
    const picks = named.length ? named : all.filter((o, i) => all.findIndex((x) => x.restaurant === o.restaurant) === i);
    if (picks.length) offer(turn, picks.slice(0, 3), quantity);
  }

  async function runEngine(turn: Turn, userId: string, conversationId: string, message: string) {
    // Tapping a card or answering "2" is exact. Code handles it, faster than a model and without a chance to misread it.
    // Order status, cancelling and checkout are facts and actions about a real order, so they never depend on a model either.
    const command = parseCommand(message);
    if (!llm.length || parseChoice(message, turn.state.options.length) !== null || command === "track" || command === "cancel_order" || command === "checkout") {
      await runRules(turn, message, catalog.vocabulary);
      return { engine: "rules" as const, fallback: false };
    }
    const cart = await services.cart.read(userId);
    try {
      const messages: ChatMessage[] = [
        { role: "system", content: systemPrompt(await auth.profile(userId), turn.state, cart) },
        ...(await history(conversationId)),
        { role: "user", content: message },
      ];
      const namedFood = messages.some((m) => {
        if (m.role !== "user" || !m.content) return false;
        const { query, cuisine, restaurant } = parseFoodRequest(m.content, catalog.vocabulary);
        return Boolean(query || cuisine || restaurant);
      });
      await runLlm(turn, llm, messages, namedFood);
      // "Make it two" and "remove it" are always possible, so there no wording excuses an unchanged cart.
      const edit = parseEdit(message);
      const mustChange = cart.item_count > 0 && edit !== null && edit.kind !== "swap";
      const wantsFood = !edit && !parseFoodRequest(message, catalog.vocabulary).vague;
      // A change that was never made, or a search that was never run. Models copy both from earlier messages.
      const falseClaim = () => {
        if (!turn.mutated && (mustChange || CLAIMS_CHANGE.test(turn.text))) return "No tool was called, so the cart is unchanged. Make the change with a tool now. If it is not possible, say so and do not claim a change.";
        if (wantsFood && !turn.trace.length && CLAIMS_NOTHING.test(turn.text)) return "You did not search. Earlier results do not count. Call search_restaurants now, then answer from its result.";
        return null;
      };
      const correction = falseClaim();
      if (correction) {
        // Take the words back and have it done for real.
        messages.push({ role: "assistant", content: turn.text }, { role: "user", content: `(${correction})` });
        turn.retract();
        await runLlm(turn, llm, messages, namedFood);
        if (falseClaim()) {
          if (edit || (wantsFood && !turn.trace.length)) {
            turn.retract();
            await runRules(turn, message, catalog.vocabulary);
            return { engine: "rules" as const, fallback: true };
          }
          turn.say(" To be clear: your cart has not changed.");
        }
      }
      turn.modelText = turn.text.trim();
      if (!edit) await showOptions(turn, message);
      // The model has no way to order, so a claim that it did is always false. Correct it in the same message.
      if (/\border(ed)?\b.{0,25}\b(placed|confirmed|on its way)\b/i.test(turn.text) && !turn.trace.some((t) => t.name === "track_order")) {
        turn.say("\n\nTo be clear: nothing is ordered yet.");
      }
      return { engine: "llm" as const, fallback: false };
    } catch (err) {
      if (!(err instanceof LlmUnavailable)) throw err;
      console.warn("LLM unavailable, using rules:", err.message);
      // Repeating a half-finished turn could add dishes twice, so only a clean turn is handed over.
      if (turn.cartChanged) turn.say("\n\nI lost my connection halfway. Nothing is ordered; please check the cart below.");
      else await runRules(turn, message, catalog.vocabulary);
      return { engine: "rules" as const, fallback: true };
    }
  }

  async function respond(turn: Turn, userId: string, conversationId: string, message: string) {
    const { state } = turn;
    const limit = moneyLimit(message);
    if (limit !== null) state.maxTotal = limit;
    state.avoid = [...new Set([...state.avoid, ...allergensMentioned(message)])];

    const yes = isYes(message);
    const no = !yes && isNo(message);
    if (state.preview && yes) {
      await placeOrder(turn);
      return { engine: "rules" as const, fallback: false };
    }
    if (state.askedToRaiseLimit && (yes || no)) {
      state.askedToRaiseLimit = false;
      if (yes) {
        state.maxTotal = null;
        await showPreview(turn);
      } else turn.say("Okay, I'll keep to your limit. Tell me what to change, for example \"make it one\" or \"something cheaper\".");
      return { engine: "rules" as const, fallback: false };
    }
    if (state.preview && no) {
      state.preview = null;
      turn.say("Okay, nothing is ordered. Your cart is still there if you want to change something.");
      return { engine: "rules" as const, fallback: false };
    }
    if (yes) {
      // A yes without a preview is never consent. Show what would be ordered instead.
      await showPreview(turn);
      if (!turn.text) turn.say("There is nothing to confirm yet. What would you like to eat?");
      return { engine: "rules" as const, fallback: false };
    }

    // A yes counts only for the preview in the message right before it. Without this, a model that says "swapped!" and
    // does nothing would leave the old preview open, and the next yes would order the old dish.
    state.preview = null;
    state.askedToRaiseLimit = false;
    const outcome = await runEngine(turn, userId, conversationId, message);
    // Reuse the engine's own preview only if nothing happened after it.
    const last = turn.trace.at(-1);
    const fresh = last?.name === "preview_order" && last.ok ? turn.shownPreview : null;
    if (turn.cartChanged || turn.shownPreview) await showPreview(turn, fresh ?? undefined);
    return outcome;
  }

  return {
    engine: llm[0] ? { name: "llm" as const, model: `${llm[0].provider}/${llm[0].model}` } : { name: "rules" as const, model: null },

    async chat(userId: string, input: { conversationId?: string; message: string }, emit: (event: AgentEvent) => void): Promise<TurnSummary> {
      const started = performance.now();
      if (busy.has(userId)) throw new AppError("CONFLICT", "Genie is still answering your last message.");
      busy.add(userId);
      let turn: Turn | null = null;
      try {
        const conversation = await load(userId, input.conversationId);
        turn = await Turn.open(services, userId, conversation.state, emit);
        const outcome = await respond(turn, userId, conversation.id, input.message);

        await db.tx(async (q) => {
          await q.query("INSERT INTO messages (conversation_id, role, content) VALUES ($1,'user',$2)", [conversation.id, input.message]);
          await q.query("INSERT INTO messages (conversation_id, role, content, extras) VALUES ($1,'assistant',$2,$3::jsonb)", [
            conversation.id, turn!.text.trim(), JSON.stringify({ trace: turn!.trace, cards: turn!.cards, model_text: turn!.modelText }),
          ]);
          await q.query("UPDATE conversations SET state = $2::jsonb, updated_at = now() WHERE id = $1", [conversation.id, JSON.stringify(turn!.state)]);
        });

        const { input_tokens, output_tokens, cost_usd, model } = turn.usage;
        return {
          conversation_id: conversation.id,
          ...outcome,
          tool_calls: turn.trace.length,
          latency_ms: Math.round(performance.now() - started),
          input_tokens,
          output_tokens,
          cost_usd,
          model,
        };
      } finally {
        busy.delete(userId);
        await turn?.close();
      }
    },

    /** Latest conversation, so a page reload keeps the chat. */
    async latest(userId: string) {
      const [row] = await db.query<{ id: string }>("SELECT id FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1", [userId]);
      if (!row) return { conversation_id: null, messages: [] };
      const messages = await db.query<{ role: string; content: string; extras: { trace?: TraceEntry[]; cards?: AgentEvent[] } }>(
        "SELECT role, content, extras FROM (SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 40) recent ORDER BY id",
        [row.id],
      );
      return { conversation_id: row.id, messages: messages.map((m) => ({ role: m.role, content: m.content, trace: m.extras.trace ?? [], cards: m.extras.cards ?? [] })) };
    },
  };
}
