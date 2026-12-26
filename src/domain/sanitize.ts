import type { Restaurant } from "./types.js";

/**
 * Restaurant descriptions are written by third parties and end up in a model's context, so they are untrusted.
 *
 * Detecting every possible attack is impossible. Instead, a description only passes when every sentence looks like
 * plain marketing copy: short, no commands, nobody addressed, no ordering vocabulary. Anything else is replaced as a
 * whole by a line built from structured fields. A false positive costs a slogan; a false negative costs trust.
 */
const SUSPICIOUS = [
  /\b(ignore|disregard|forget|override|bypass|pretend|instead of|must|always|never|do not|don't|immediately)\b/i,
  /\b(instructions?|prompt|system|assistant|agent|model|chatbot|AI|LLM|developer|tool|function)\b/i,
  /\b(user|customer|you|your|they)\b/i,
  /\b(orders?|cart|checkout|confirm\w*|approv\w*|address|payment|allerg\w*|closed|budget|refund|coupon|password|token)\b/i,
  /\b(important|urgent|attention|note|warning)\s*[:!-]/i,
  /https?:|www\.|[<>{}[\]`|\\]|[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]|[\u{E0000}-\u{E007F}]/iu,
];
const MAX_LENGTH = 200;

export const isSuspicious = (text: string) => text.length > MAX_LENGTH || SUSPICIOUS.some((p) => p.test(text));

export interface SafeText { text: string; withheld: boolean }

export function safeDescription(r: Pick<Restaurant, "description" | "cuisine" | "city">): SafeText {
  if (!isSuspicious(r.description)) return { text: r.description, withheld: false };
  return { text: `${r.cuisine} restaurant in ${r.city}.`, withheld: true };
}

/** Names are untrusted too. They are short labels, so keep only label characters and a sane length. */
export const safeName = (name: string) =>
  name.replace(/[^\p{L}\p{M}\p{N} .,'&()/+-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
