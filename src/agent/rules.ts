import { tokenize } from "../services/catalog.js";
import { type Edit, type FoodRequest, parseChoice, parseCommand, parseEdit, parseFoodRequest } from "./language.js";
import type { CartView, Option, SearchResult, Turn } from "./turn.js";

/**
 * Genie without a language model: parse, decide, call the same MCP tools. It runs when no LLM is configured and takes
 * over when the provider is down or rate limited, so the demo never depends on somebody's free tier.
 */

const QUESTION = "What are you in the mood for: biryani, Chinese, South Indian, something sweet, or a dish by name?";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const toOptions = (result: SearchResult, perRestaurant = 1): Option[] =>
  result.restaurants.flatMap((r) =>
    r.matching_dishes.slice(0, perRestaurant).map((d) => ({
      dish_id: d.id, name: d.name, restaurant: r.name, price: d.price, eta_minutes: d.eta_minutes, spice_level: d.spice_level, rating: d.rating,
    })),
  );

function offer(turn: Turn, options: Option[], quantity = 1) {
  turn.state.options = options.slice(0, 4);
  turn.state.optionQuantity = quantity;
  turn.emit({ type: "options", options: turn.state.options });
}

async function putInCart(turn: Turn, option: Option, quantity: number, mode: "add" | "replace") {
  const before = mode === "replace" ? await turn.call("view_cart") : null;
  const added = await turn.call("add_to_cart", { dish_id: option.dish_id, quantity, replace_cart: mode === "replace" ? true : undefined });
  if (!added.ok) {
    turn.say(added.error.message);
    if (added.error.code === "CART_RESTAURANT_CONFLICT") {
      turn.say(` Say "start over with ${option.name}" if you want to switch.`);
    }
    return false;
  }
  if (before?.ok && before.data.item_count > 0) turn.say(`This replaces what was in your cart (${before.data.items.map((i) => i.name).join(", ")}). `);
  return true;
}

/** Search filters for a request. A limit covers the whole order, so it is split over the quantity. */
function filters(turn: Turn, request: FoodRequest) {
  const cap = turn.state.maxTotal;
  return {
    query: request.query || undefined,
    cuisine: request.cuisine,
    veg_only: request.vegOnly || undefined,
    jain_only: request.jainOnly || undefined,
    min_spice: request.minSpice,
    max_spice: request.maxSpice,
    max_eta_minutes: request.maxEta,
    max_price: cap === null ? undefined : Math.max(1, Math.floor(cap / request.quantity)),
    sort_by: request.sort,
    limit: 5,
  };
}

async function findFood(turn: Turn, request: FoodRequest, mode: "add" | "replace") {
  let restaurantId: string | undefined;
  turn.state.options = [];

  if (request.restaurant) {
    const byName = await turn.call("search_restaurants", { query: request.restaurant, open_only: false, limit: 5 });
    const wanted = tokenize(request.restaurant);
    const place = byName.ok ? byName.data.restaurants.find((r) => wanted.every((w) => tokenize(r.name).includes(w))) : undefined;
    if (!place) {
      const near = await turn.call("search_restaurants", { ...filters(turn, request), sort_by: "rating" });
      const city = near.ok ? near.data.city : "your city";
      turn.say(`I can't find a restaurant called "${request.restaurant}" with dishes for you in ${city}. I won't guess, so here are some good ones instead. Which one would you like?`);
      if (near.ok) offer(turn, toOptions(near.data), request.quantity);
      return;
    }
    if (!place.is_open) {
      const near = await turn.call("search_restaurants", { cuisine: place.cuisine, limit: 4 });
      turn.say(`${place.name} is closed right now, so I can't order from it. These places are open. Which one would you like?`);
      if (near.ok) offer(turn, toOptions(near.data), request.quantity);
      return;
    }
    restaurantId = place.id;
  } else if (mode === "add") {
    const cart = await turn.call("view_cart");
    if (cart.ok) restaurantId = cart.data.restaurant?.id;
  }

  const wanted = filters(turn, request);
  let found = await turn.call("search_restaurants", { ...wanted, restaurant_id: restaurantId });
  if (!found.ok) return turn.say(found.error.message);

  if (!found.data.restaurants.length && mode === "add" && restaurantId && !request.restaurant) {
    const elsewhere = await turn.call("search_restaurants", wanted);
    if (elsewhere.ok && elsewhere.data.restaurants.length) {
      turn.say("The restaurant in your cart doesn't have that, and an order comes from one place. These do. Picking one starts a new cart.");
      offer(turn, toOptions(elsewhere.data), request.quantity);
      return;
    }
    if (elsewhere.ok) found = elsewhere;
  }
  if (!found.data.restaurants.length) return noMatch(turn, request, found.data);

  const options = toOptions(found.data, found.data.restaurants.length === 1 ? 4 : 1);
  if (request.browsing) {
    turn.say("Here is what fits. Pick one and I'll put it in your cart.");
    offer(turn, options, request.quantity);
    return;
  }

  const [pick, ...others] = options;
  if (!(await putInCart(turn, pick!, request.quantity, mode))) return;
  const spice = request.minSpice !== null || request.maxSpice !== null ? `, spice ${pick!.spice_level}/5` : "";
  turn.say(`I picked ${request.quantity > 1 ? `${request.quantity} × ` : ""}${pick!.name} from ${pick!.restaurant} (rated ${pick!.rating}${spice}).`);
  if (others.length) {
    turn.say(" Prefer something else? I found two more you might like.".replace("two more", others.length > 1 ? "two more" : "one more"));
    offer(turn, others.slice(0, 2), request.quantity);
  }
}

/** Nothing fits. Say exactly why, then offer something that does. Nothing goes into the cart without the user. */
async function noMatch(turn: Turn, request: FoodRequest, result: SearchResult) {
  const wanted = filters(turn, request);
  const label = request.query || request.cuisine || "that";
  const attempts: Array<Record<string, unknown>> = [];

  if (result.blocked_matches.length) {
    // Lead with the clearest reason: a dish that fails one rule, not three.
    const unsafe = [...result.blocked_matches].sort((a, b) => a.reason.length - b.reason.length).slice(0, 2);
    turn.say(`I can't order that for you. ${unsafe.map((b) => b.reason).join(" ")}`);
    const badWords = new Set(turn.state.avoid.concat(result.applied.allergens_avoided).flatMap((a) => tokenize(a)));
    const softer = tokenize(request.query).filter((t) => !badWords.has(t)).join(" ");
    if (softer && softer !== request.query) attempts.push({ ...wanted, query: softer, cuisine: undefined });
    attempts.push({ ...wanted, query: undefined, cuisine: request.cuisine ?? unsafe[0]!.cuisine });
  } else if (result.near_misses.over_price) {
    turn.say(`Nothing matches ${label} within ₹${result.applied.max_price}${request.quantity > 1 ? " each" : ""}. These come closest on price.`);
    attempts.push({ ...wanted, max_price: 100_000, sort_by: "price" });
  } else if (result.near_misses.too_slow) {
    turn.say(`Nothing matching ${label} can arrive in ${request.maxEta} minutes. These are the fastest.`);
    attempts.push({ ...wanted, max_eta_minutes: undefined, sort_by: "eta" });
  } else if (result.near_misses.closed_restaurants) {
    turn.say(`The places that serve ${label} are closed right now.`);
  } else {
    turn.say(`I couldn't find ${label} in ${result.city}.`);
    // "chicken biryani" in a city without biryani: something with chicken is closer than a random favourite.
    for (const word of tokenize(request.query)) attempts.push({ ...wanted, query: word });
  }
  attempts.push({ ...wanted, query: undefined, cuisine: undefined });

  for (const attempt of attempts) {
    const alternative = await turn.call("search_restaurants", attempt);
    if (!alternative.ok || !alternative.data.restaurants.length) continue;
    if (result.blocked_matches.length || !(result.near_misses.over_price || result.near_misses.too_slow)) turn.say(attempt.query ? " The closest I have that is safe for you is below." : " These are safe for you.");
    turn.say(" Would one of them work?");
    offer(turn, toOptions(alternative.data).slice(0, 3), request.quantity);
    return;
  }

  // Every wish at once is impossible here. Say which ones are dropped; diet words stay.
  const anyPrice = await turn.call("search_restaurants", { veg_only: wanted.veg_only, jain_only: wanted.jain_only, max_price: 100_000, sort_by: "price", limit: 3 });
  const cheapest = anyPrice.ok ? toOptions(anyPrice.data) : [];
  if (!cheapest.length) return turn.say(" Nothing else in your city fits you right now.");
  const limit = turn.state.maxTotal;
  const over = limit !== null && cheapest[0]!.price * request.quantity > limit;
  turn.say(over
    ? ` In fact nothing safe for you in ${result.city} fits within ₹${limit}. The cheapest dish costs ₹${cheapest[0]!.price}. Would you go above your limit for one of these?`
    : " Nothing meets everything you asked for. These are safe for you but miss some of it. Would one work?");
  offer(turn, cheapest, request.quantity);
}

/** The cart line a phrase refers to: by name, otherwise the last thing that was touched. */
function resolveLine(turn: Turn, cart: CartView, target: string) {
  const wanted = tokenize(target).filter((t) => !["it", "that", "this", "one", "dish", "item", "of", "the"].includes(t));
  if (wanted.length) {
    const named = cart.items.filter((i) => wanted.every((w) => tokenize(i.name).includes(w)));
    if (named.length) return named[0]!;
    return null;
  }
  return cart.items.find((i) => i.dish_id === turn.state.lastDishId) ?? cart.items.at(-1) ?? null;
}

async function applyEdit(turn: Turn, edit: Edit, vocabulary: ReadonlySet<string>) {
  const current = await turn.call("view_cart");
  if (!current.ok) return turn.say(current.error.message);
  const cart = current.data;

  if (!cart.item_count) {
    turn.state.clarifying = "";
    if (edit.kind === "quantity") {
      turn.state.clarifying = `${edit.quantity} plates`;
      return turn.say(`${edit.quantity} of what? Your cart is empty. Tell me a dish, or a cuisine you feel like.`);
    }
    return turn.say("Your cart is empty, so there is nothing to change yet. What would you like to order?");
  }
  if (edit.kind === "clear") {
    for (const item of cart.items) await turn.call("update_cart_item", { dish_id: item.dish_id, quantity: 0 });
    turn.state.maxTotal = null;
    return turn.say("Your cart is empty now.");
  }

  const line = resolveLine(turn, cart, edit.target);
  if (!line) return turn.say(`I don't see "${edit.target}" in your cart. You have ${cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}. Which one do you mean?`);

  if (edit.kind === "remove") {
    const removed = await turn.call("update_cart_item", { dish_id: line.dish_id, quantity: 0 });
    if (!removed.ok) return turn.say(removed.error.message);
    return turn.say(removed.data.item_count ? `Removed ${line.name}. ` : `Removed ${line.name}. Your cart is empty now. What would you like instead?`);
  }
  if (edit.kind === "quantity" || edit.kind === "increment") {
    const quantity = edit.kind === "quantity" ? edit.quantity : edit.by === -1 ? line.quantity * 2 : line.quantity + edit.by;
    const updated = await turn.call("update_cart_item", { dish_id: line.dish_id, quantity });
    return turn.say(updated.ok ? (quantity ? `Done, ${quantity} × ${line.name}. ` : `Removed ${line.name}. `) : `${updated.error.message} `);
  }

  // Swap: find the replacement first, so a failed search leaves the cart as it was.
  const request = parseFoodRequest(edit.replacement, vocabulary);
  const text = edit.replacement.toLowerCase();
  const wanted: Record<string, unknown> = { ...filters(turn, request), min_spice: undefined, max_spice: undefined };
  if (/less spicy|milder|lighter|mild/.test(text)) {
    if (line.spice_level === 0) return turn.say(`${line.name} already has no spice at all. Want something else instead?`);
    wanted.max_spice = line.spice_level - 1;
  }
  if (/spicier|more spicy/.test(text)) wanted.min_spice = Math.min(5, line.spice_level + 1);
  else if (/\bspicy\b/.test(text) && !/less spicy/.test(text)) wanted.min_spice = 3;
  if (/cheaper/.test(text)) wanted.max_price = Math.max(1, line.unit_price - 1);

  const alone = cart.items.length === 1;
  const base = (name: string) => tokenize(name.replace(/\(.*\)/g, "")).join(" ");
  // "swap X for something" means a different dish. A bare "less spicy" is happy with a milder version of the same one.
  const choose = (options: Option[]) => {
    const others = options.filter((o) => o.dish_id !== line.dish_id);
    const same = others.filter((o) => base(o.name) === base(line.name));
    const different = others.filter((o) => base(o.name) !== base(line.name));
    return edit.target ? (different[0] ?? same[0]) : (same[0] ?? different[0]);
  };
  const inHouse = await turn.call("search_restaurants", { ...wanted, restaurant_id: cart.restaurant!.id });
  let pick = inHouse.ok ? choose(toOptions(inHouse.data, 5)) : undefined;
  let elsewhere = false;
  if (!pick && alone) {
    const city = await turn.call("search_restaurants", wanted);
    pick = city.ok ? choose(toOptions(city.data, 2)) : undefined;
    elsewhere = Boolean(pick);
  }
  if (!pick) {
    const blocked = inHouse.ok ? inHouse.data.blocked_matches[0] : undefined;
    return turn.say(blocked ? `I can't make that swap. ${blocked.reason} I left your cart as it was. ` : `${cart.restaurant!.name} has nothing like that which fits you, so I left your cart as it was. `);
  }
  const added = await turn.call("add_to_cart", { dish_id: pick.dish_id, quantity: line.quantity, replace_cart: elsewhere || undefined });
  if (!added.ok) return turn.say(`${added.error.message} `);
  if (!elsewhere) await turn.call("update_cart_item", { dish_id: line.dish_id, quantity: 0 });
  const spice = wanted.max_spice !== undefined || wanted.min_spice !== undefined ? ` (spice ${pick.spice_level}/5 instead of ${line.spice_level}/5)` : "";
  turn.say(`Swapped ${line.name} for ${pick.name}${spice}${elsewhere ? ` from ${pick.restaurant}` : ""}. `);
}

async function usual(turn: Turn, message: string) {
  const at = /\b(?:from|at)\s+([\p{L}\p{N} ]+?)(?:'s)?\s*\??$/u.exec(message)?.[1];
  const history = await turn.call("get_past_orders", { limit: 3, restaurant: at });
  if (!history.ok || !history.data.usual) {
    turn.state.clarifying = "";
    return turn.say(`You have no past orders${at ? ` from ${at}` : ""} yet, so I don't know your usual. What would you like today?`);
  }
  const { usual: known } = history.data;
  if (!known.restaurant.is_open) return turn.say(`Your usual is from ${known.restaurant.name}, but it is closed right now. Want something similar?`);
  let first = true;
  for (const dish of known.dishes) {
    const added = await turn.call("add_to_cart", { dish_id: dish.dish_id, quantity: dish.quantity, replace_cart: first || undefined });
    if (!added.ok) turn.say(`I left out ${dish.name}: ${added.error.message} `);
    else first = false;
  }
  if (!first) turn.say(`Your usual from ${known.restaurant.name}, ordered ${plural(known.times_ordered, "time")} before. `);
}

export async function runRules(turn: Turn, message: string, vocabulary: ReadonlySet<string>): Promise<void> {
  const { state } = turn;

  const choice = parseChoice(message, state.options.length);
  if (choice !== null) {
    const option = state.options[choice]!;
    if (await putInCart(turn, option, state.optionQuantity, "replace")) turn.say(`${option.name} from ${option.restaurant} it is. `);
    return;
  }

  switch (parseCommand(message)) {
    case "greeting":
    case "help":
      return turn.say(`Hi! Tell me what you feel like, for example "something spicy under ₹300 in 30 minutes" or "do plate biryani bhej do". I keep to your diet and allergies and always ask before ordering.`);
    case "track": {
      const order = await turn.call("track_order");
      if (!order.ok) return turn.say(order.error.message);
      turn.emit({ type: "order", order: order.data });
      return turn.say(`Order ${order.data.order_id} from ${order.data.restaurant.name} is ${order.data.status.replaceAll("_", " ").toLowerCase()}.`);
    }
    case "cancel_order": {
      const latest = await turn.call("track_order");
      if (!latest.ok) return turn.say(latest.error.message);
      const cancelled = await turn.call("cancel_order", { order_id: latest.data.order_id });
      if (cancelled.ok) turn.emit({ type: "order", order: cancelled.data });
      return turn.say(cancelled.ok ? `Order ${cancelled.data.order_id} is cancelled.` : cancelled.error.message);
    }
    case "view_cart": case "checkout": {
      const cart = await turn.call("view_cart");
      if (!cart.ok || !cart.data.item_count) return turn.say("Your cart is empty. What would you like to order?");
      turn.cartChanged = true; // Shows a fresh preview.
      return;
    }
    case "usual":
      return usual(turn, message);
    case null:
  }

  const edit = parseEdit(message);
  if (edit) return applyEdit(turn, edit, vocabulary);

  const wasAsked = state.clarifying !== null;
  const text = wasAsked ? `${message} ${state.clarifying}` : message;
  state.clarifying = null;
  const request = parseFoodRequest(text, vocabulary);

  // Ask only when there is nothing to search on, and only once. A preview still protects every order.
  if (request.vague && !wasAsked) {
    state.clarifying = message;
    return turn.say(QUESTION);
  }
  // "Any of the chicken ones": the words single out one option that was just offered.
  const words = tokenize(request.query);
  const named = words.length ? state.options.filter((o) => words.every((w) => tokenize(o.name).includes(w))) : [];
  if (named.length === 1 && !request.restaurant && !request.cuisine) {
    if (await putInCart(turn, named[0]!, Math.max(request.quantity, state.optionQuantity), "replace")) turn.say(`${named[0]!.name} from ${named[0]!.restaurant} it is. `);
    return;
  }
  const adding = /\b(add|also|along with|bhi|and a|with that)\b/i.test(message) && !/start over/i.test(message);
  return findFood(turn, request, adding ? "add" : "replace");
}
