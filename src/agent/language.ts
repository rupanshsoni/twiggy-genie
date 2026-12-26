import { allergensMentioned } from "../domain/allergens.js";
import { resolveCuisine, tokenize } from "../services/catalog.js";

/** Reads English and Hinglish. Shared by both engines: consent and limits are always read by code, never by the model. */

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, couple: 2,
  ek: 1, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, das: 10,
};
const NUMBER = String.raw`(\d{1,3}|${Object.keys(NUMBERS).join("|")}|do)`;
const toNumber = (raw: string) => (raw === "do" ? 2 : (NUMBERS[raw] ?? Number(raw)));

const YES_CORE = new Set("yes yep yeah yup y ok okay sure confirm confirmed proceed haan han haa ha ji theek thik done absolutely definitely".split(" "));
const YES_PHRASE = /^(go ahead|place (it|the order|order|my order)|order (it|kar do|karo)|do it|kar do|kardo|bhej do|mangwa do|mangao|sounds good|looks good|perfect|please do)\b/;
const YES_FILLER = new Set(
  "please go ahead place it the order my now that this is fine good great do kar karo kardo bhej mangwa mangao hai bhai yaar thanks thank you to and i am sounds looks perfect hi one more time again sahi".split(" "),
);

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/**
 * A yes counts only when the whole message is a yes. "Yes but make it two" is an edit, so it returns false and the
 * user sees a new preview.
 */
export function isYes(text: string): boolean {
  const list = words(text);
  if (!list.length || list.length > 10 || text.includes("?")) return false;
  const joined = list.join(" ");
  if (!list.some((w) => YES_CORE.has(w)) && !YES_PHRASE.test(joined)) return false;
  return list.every((w) => YES_CORE.has(w) || YES_FILLER.has(w));
}

export function isNo(text: string): boolean {
  const t = words(text).join(" ");
  return /^(no|nope|nah|n|nahi|nahin|na|mat karo|rehne do|cancel|cancel it|stop|don't|dont|do not|not now|wait|leave it|never mind|nevermind)( (thanks|thank you|please|order|it|that|now|yet|bhai|ji|don't|do|place|the|wait|cancel|karo|mat|place it|order it))*$/.test(t);
}

/** Spending limit for the whole order: "under 300", "₹250 max", "300 ke andar". Never mistakes minutes for money. */
export function moneyLimit(text: string): number | null {
  const t = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(\d+(?:\.\d+)?)\s*k\b/g, (_, n) => String(Number(n) * 1000));
  const notTime = String.raw`(?![\d.]|\s*(?:-|to)?\s*(?:min|hour|hr|km|star))`;
  const before = new RegExp(
    String.raw`(?:under|below|less than|within|max(?:imum)?(?: of)?|up ?to|not more than|no more than|at most|budget(?: is| of|:)?|limit(?: is| of)?)\s*(?:₹|rs\.?|inr|rupees)?\s*(\d{2,6})${notTime}`,
  ).exec(t);
  const after = /(?:₹|rs\.?|inr)?\s*(\d{2,6})\s*(?:₹|rs\.?|rupees|rupaye|bucks)?\s*(?:ke andar|se kam|tak\b|max\b|or less|or under|ke niche)/.exec(t);
  const value = before?.[1] ?? after?.[1];
  return value ? Number(value) : null;
}

export function minutesLimit(text: string): number | null {
  const t = text.toLowerCase();
  const m = /(\d{1,3})\s*-?\s*(?:min\b|mins\b|minutes?\b)/.exec(t);
  if (m) return Number(m[1]);
  if (/half an hour|half hour|aadhe ghante/.test(t)) return 30;
  if (/\b(?:an|one|1|ek)\s*(?:hour|hr|ghante)/.test(t)) return 60;
  return null;
}

export interface FoodRequest {
  query: string;
  cuisine: string | null;
  restaurant: string | null;
  quantity: number;
  minSpice: number | null;
  maxSpice: number | null;
  maxEta: number | null;
  vegOnly: boolean;
  jainOnly: boolean;
  sort: "price" | "eta" | null;
  /** True when the message holds nothing to search on, so the agent has to ask. */
  vague: boolean;
  /** The user wants to look, not buy: "show me", "suggest". */
  browsing: boolean;
}

const HINGLISH: Array<[RegExp, string]> = [
  [/\bkam (teekha|tikha|spicy|mirchi)\b/g, "less spicy"],
  [/\b(teekha|tikha|teekhi|chatpata|chatpati|mirchi wala)\b/g, "spicy"],
  [/\b(meetha|mithai|mitha)\b/g, "dessert"],
  [/\b(sasta|saste|sasti)\b/g, "cheap"],
  [/\b(jaldi|turant)\b/g, "quick"],
  [/\b(halka|halki)\b/g, "light"],
  [/\bshakahari\b/g, "vegetarian"],
  [/\b(murg|murgh|murgi)\b/g, "chicken"],
  [/\b(chawal)\b/g, "rice"],
];
export const fromHinglish = (text: string) => HINGLISH.reduce((t, [from, to]) => t.replace(from, to), text.toLowerCase());

/** Words that carry no food meaning. What is left after removing them is what the user wants to eat. */
const CHATTER = new Set(
  `a an the and or to for of from with without in on at by is am are be it its this that these those there here my me mine i im i'm we us our you your they them their he she
   can could would will shall should may might please pls plz want wanna need like love have has had get gets give bring grab send order ordering ordered buy book find show see look looking
   suggest recommend recommended recommendation list option options what whats what's which who how about some something someone any anything thing things else other another more few lot really very just only also add
   food foods meal meals dish dishes item items lunch dinner breakfast brunch supper snack snacks tonight today now later asap eat eating hungry starving feel feeling mood craving
   nice good great best tasty yummy delicious fresh popular top rated better special whatever surprise kind type sort
   spicy spice spicier hot fiery mild milder light lighter less under below within max maximum upto up than not no more most least budget limit rs inr rupees rupee bucks price total
   cheap cheaper cheapest affordable quick quickly fast fastest soon arrives arrive arriving deliver delivered delivery minutes minute mins min hour half time
   veg vegetarian vegan nonveg non jain eggetarian pure allergic allergy allergies free avoid zero skip peanut peanuts nut nuts gluten soy soya dairy milk shellfish lactose wheat intolerant
   people person persons office team family friends friend party plate plates portion portions serving servings x hi hello hey hii namaste thanks thank ok okay yes no so but if then as do does did dont don't
   restaurant restaurants place places near nearby open menu swap replace change switch instead make
   ll ve re
   chahiye chaiye mangwa mangao mangwao karo kar kardo khana khane hai hain mujhe mera meri mere hume humein ke ki ka se kam andar tak aur bhai yaar kuch koi ek bhook bhookh lagi wala wali bina ho jaye khilao dedo dena de`.split(/\s+/),
);

const RESTAURANT_PHRASE = /\b(?:from|at)\s+(?:the\s+)?(.+?)(?=\s*(?:,|\.|!|\?|$)|\s+(?:whatever|please|under|below|with|without|for|in|within|and|that|which|something|anything|jo)\b)/;
const TIME_PLACE = /^(home|office|work|there|here|here only|menu|the menu|you|now)$/;

export function parseFoodRequest(raw: string, vocabulary: ReadonlySet<string>): FoodRequest {
  let text = fromHinglish(raw);
  const allergens = allergensMentioned(text);
  const maxEta = minutesLimit(text);
  const limit = moneyLimit(text);

  let restaurant: string | null = null;
  const from = RESTAURANT_PHRASE.exec(text);
  if (from && !TIME_PLACE.test(from[1]!.trim()) && !resolveCuisine(from[1]!)) {
    restaurant = from[1]!.trim();
    text = text.replace(from[0], " ");
  }

  // Remove amounts and times first so the number that remains can only be a quantity.
  const rest = text.replace(/₹\s*[\d,]+/g, " ").replace(/\d+\s*-?\s*(min\w*|hours?|km|rs\b|rupees)/g, " ")
    .replace(/\b(under|below|less than|within|max|maximum|up ?to|budget(?: is| of)?|at most|not more than|no more than|limit(?: is| of)?)\s*(rs\.?|inr)?\s*[\d,]+k?/g, " ")
    .replace(/\b[\d,]+\s*(rs\.?|rupees)?\s*(ke andar|se kam|tak\b|max\b|or less)/g, " ");
  const quantityMatch =
    new RegExp(String.raw`\bfor\s+${NUMBER}\b`).exec(rest) ??
    new RegExp(String.raw`\b${NUMBER}\s*(?:x|plates?|portions?|servings?)?\s+(?=[a-z])`).exec(rest.replace(/\b(one|ek|do)\s+(?:of|you|we|they|more|time)\b/g, " ").replace(/\b(kar|bhej|mangwa|de|hata|bana)\s+do\b/g, " "));
  const quantity = quantityMatch ? Math.max(1, toNumber(quantityMatch[1]!)) : 1;

  const cuisineWords = /south indian|north indian|street food/.exec(rest)?.[0] ?? null;
  const tokens = tokenize(cuisineWords ? rest.replace(cuisineWords, " ") : rest).filter((t) => t.length > 1 && !/^\d+$/.test(t) && !(t in NUMBERS));
  let cuisine = cuisineWords ? resolveCuisine(cuisineWords) : null;
  const known: string[] = [];
  const unknown: string[] = [];
  for (const token of tokens) {
    if (CHATTER.has(token) || CHATTER.has(`${token}s`)) continue;
    const asCuisine = vocabulary.has(token) ? null : resolveCuisine(token);
    if (asCuisine) cuisine ??= asCuisine;
    else (vocabulary.has(token) ? known : unknown).push(token);
  }
  const query = (known.length ? known : cuisine ? [] : unknown).join(" ");

  const lessSpicy = /\b(less spicy|mild|milder|not (too |so )?spicy|no spice|light)\b/.test(text);
  const spicy = !lessSpicy && /\b(spicy|hot|fiery)\b/.test(text);
  const jainOnly = /\bjain\b/.test(text);
  const vegOnly = !/\bnon[ -]?veg/.test(text) && /\b(veg|vegetarian|vegan)\b/.test(text);
  const sort = /\b(cheap|cheapest|affordable)\b/.test(text) ? "price" : /\b(quick|quickly|fast|fastest|asap)\b/.test(text) ? "eta" : null;
  const signals = [query, cuisine, restaurant, spicy, lessSpicy, jainOnly, vegOnly, sort, allergens.length, maxEta, limit];

  return {
    query, cuisine, restaurant, quantity,
    minSpice: spicy ? 3 : null,
    maxSpice: lessSpicy ? 2 : null,
    maxEta, vegOnly, jainOnly, sort,
    vague: !signals.some(Boolean),
    browsing: /\b(show|suggest|recommend|options|list|which|what (do|are|is|can)|what's (good|there)|find)\b/.test(text) && !/\b(order|add|get me|whatever)\b/.test(text),
  };
}

export type Edit =
  | { kind: "quantity"; quantity: number; target: string }
  | { kind: "increment"; by: number; target: string }
  | { kind: "swap"; target: string; replacement: string }
  | { kind: "remove"; target: string }
  | { kind: "clear" };

/** Cart edits: "make it two", "swap the paneer for something less spicy", "remove the rice", "ek aur". */
export function parseEdit(raw: string): Edit | null {
  const text = fromHinglish(raw).replace(/^(yes|ok|okay|haan|actually|and|but|please|no)[\s,]+(?:but\s+)?/, "").replace(/[.!?]+$/, "").trim();
  let m: RegExpExecArray | null;
  if (/\b(clear|empty|reset)\b.*\bcart\b|\bcart\b.*\b(khali|clear)\b|^start over$/.test(text)) return { kind: "clear" };
  if ((m = /^(?:can you |could you )?(?:swap|replace|switch|change)\s+(?:out\s+)?(?:the\s+|my\s+)?(.+?)\s+(?:for|with|to)\s+(.+)$/.exec(text))) {
    const quantity = new RegExp(`^${NUMBER}(?: plates?)?$`).exec(m[2]!);
    if (quantity) return { kind: "quantity", quantity: toNumber(quantity[1]!), target: m[1]! };
    return { kind: "swap", target: m[1]!, replacement: m[2]! };
  }
  if ((m = new RegExp(String.raw`^(?:make|change|set)\s+(?:it|that|this|the\s+(.+?)|(.+?))\s+(?:to\s+|a\s+)?${NUMBER}(?:\s+(?:plates?|please|portions?))?$`).exec(text))) {
    return { kind: "quantity", quantity: toNumber(m[3]!), target: m[1] ?? m[2] ?? "" };
  }
  if ((m = new RegExp(String.raw`^(?:isko|ise|iska|usko|isse)?\s*${NUMBER}\s+(?:kar ?do|karo|kar dena|bana do)$`).exec(text))) {
    return { kind: "quantity", quantity: toNumber(m[1]!), target: "" };
  }
  if (/^(double it|double that|dugna)/.test(text)) return { kind: "increment", by: -1, target: "" };
  if ((m = /^(?:add )?(?:one more|another one|another|1 more|ek aur)(?: plate)?(?:\s+(?:of\s+)?(?:the\s+)?(.+))?$/.exec(text))) {
    return { kind: "increment", by: 1, target: (m[1] ?? "").replace(/\b(please|do|kar do|bhej do)\b/g, "").trim() };
  }
  if ((m = /^(?:remove|delete|drop|take out|take off|hatao|hata do)\s+(?:the\s+|my\s+)?(.+)$/.exec(text)) || (m = /^(.+?)\s+(?:hata do|hatao|nikal do)$/.exec(text))) {
    return { kind: "remove", target: m[1]! };
  }
  if (/^(?:(?:something|a bit|a little|make it|can it be|i want something|thoda)\s+)*(less spicy|milder|spicier|more spicy|cheaper|lighter)(?: please| one)?$/.test(text)) {
    return { kind: "swap", target: "", replacement: text };
  }
  return null;
}

export type Command = "track" | "cancel_order" | "view_cart" | "usual" | "greeting" | "checkout" | "help";

export function parseCommand(raw: string): Command | null {
  const t = fromHinglish(raw).trim();
  if (/\bcancel\b.*\border\b|\border\b.*\bcancel\b/.test(t)) return "cancel_order";
  if (/\btrack\b|\bwhere('s| is)\b.*\b(order|food|delivery)\b|\border status\b|\bstatus\b.*\border\b|\b(kahan|kaha)\b.*\border\b|\border\b.*\b(kahan|kaha)\b|\bkitni der\b|\bhow long\b.*\border\b/.test(t)) return "track";
  if (/\b(usual|same as (last time|before|yesterday)|last order|reorder|order again|hamesha wala|wahi wala|pichhla)\b/.test(t)) return "usual";
  if (/\b(what'?s in|show|view|see|check)\b.*\bcart\b|^(my )?cart$/.test(t)) return "view_cart";
  if (/^(checkout|check out|preview|place (the |my )?order|order now|that'?s all|bas)$/.test(t)) return "checkout";
  if (/^(hi+|hello|hey|namaste|yo|good (morning|evening|afternoon))[\s!.]*(genie|there)?[\s!.]*$/.test(t)) return "greeting";
  if (/^(help|what can you do\??|how does this work\??)$/.test(t)) return "help";
  return null;
}

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, "1st": 1, "2nd": 2, "3rd": 3, pehla: 1, dusra: 2, doosra: 2, teesra: 3, last: -1 };

/** Picks from numbered options: "2", "the second one", "option 3". Returns a zero-based index. */
export function parseChoice(raw: string, count: number): number | null {
  if (!count) return null;
  const t = raw.toLowerCase().replace(/[.!,]/g, " ").replace(/\s+/g, " ").trim();
  const m = /^(?:i'?ll take |i want |give me |go with |let'?s go with |order )?(?:the |option |number |no |#)*(\d|first|second|third|1st|2nd|3rd|last|pehla|dusra|doosra|teesra)(?: one| option| wala)?(?: please)?$/.exec(t);
  if (!m) return null;
  const n = ORDINALS[m[1]!] ?? Number(m[1]);
  const index = n === -1 ? count - 1 : n - 1;
  return index >= 0 && index < count ? index : null;
}
