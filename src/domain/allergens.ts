/** Allergens the dataset tracks, with the words people actually use for them. */
const SYNONYMS: Record<string, string[]> = {
  peanut: ["peanut", "groundnut", "moongphali", "mungfali", "singdana"],
  tree_nut: ["tree nut", "treenut", "cashew", "kaju", "almond", "badam", "pistachio", "pista", "walnut", "akhrot"],
  dairy: ["dairy", "milk", "lactose", "doodh", "paneer", "cheese", "butter", "ghee", "curd", "dahi", "cream"],
  gluten: ["gluten", "wheat", "maida", "gehu", "coeliac", "celiac"],
  soy: ["soy", "soya", "soybean"],
  egg: ["egg", "anda"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "jhinga", "lobster", "crustacean"],
};

export const KNOWN_ALLERGENS = Object.keys(SYNONYMS);

const singular = (word: string) => word.replace(/(?<=[a-z]{3})s$/, "");

/**
 * Maps free text ("Peanuts", "milk", "nuts") to dataset allergens.
 * "nuts" is ambiguous, so it covers both kinds. Unknown words are kept so they still match dish names.
 */
export function normalizeAllergen(raw: string): string[] {
  const text = singular(raw.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "));
  if (!text) return [];
  if (text === "nut") return ["peanut", "tree_nut"];
  for (const [key, words] of Object.entries(SYNONYMS)) {
    if (words.includes(text)) return [key];
  }
  return [text];
}

export const normalizeAllergens = (raw: readonly string[]) => [...new Set(raw.flatMap(normalizeAllergen))].sort();

/** Words in a dish name that give an allergen away even when the restaurant forgot to declare it. */
const NAME_HINTS: Array<[RegExp, string]> = [
  [/\b(peanut|groundnut|chikki|kung pao)/i, "peanut"],
  [/\b(cashew|kaju|almond|badam|pista|walnut)/i, "tree_nut"],
  [/\b(paneer|butter|cheese|makhani|rasmalai|custard|malai|kheer|lassi|raita)/i, "dairy"],
  [/\b(paratha|naan|bhature|kulcha|noodle|brownie|pav\b|pani puri)/i, "gluten"],
  [/\b(soy|soya|manchurian|schezwan|hakka)/i, "soy"],
  [/\b(egg|anda|omelette)/i, "egg"],
  [/\b(prawn|shrimp|crab|lobster)/i, "shellfish"],
];

/** Declared allergens plus those implied by the name. Only ever adds caution, never removes it. */
export function dishAllergens(dish: { name: string; allergens: string[] }): string[] {
  const found = new Set(dish.allergens);
  for (const [pattern, allergen] of NAME_HINTS) if (pattern.test(dish.name)) found.add(allergen);
  return [...found].sort();
}

export function allergenConflicts(dish: { name: string; allergens: string[] }, avoid: readonly string[]): string[] {
  const contains = dishAllergens(dish);
  const name = dish.name.toLowerCase();
  return avoid.filter((a) => contains.includes(a) || (!KNOWN_ALLERGENS.includes(a) && name.includes(a)));
}

const MENTION = Object.entries(SYNONYMS).flatMap(([, words]) => words).concat("nut");
const MENTION_PATTERN = new RegExp(
  String.raw`(?:\bno|\bnothing with|\bwithout|\bavoid|\ballerg\w* to|\bzero|\bskip(?: the)?|\bfree of|\bfree from|\bbina)\s+(?:any\s+)?((?:(?:${MENTION.join("|")})s?(?:\s*(?:,|and|or|&|aur)\s*)?)+)`,
  "gi",
);
const FREE_PATTERN = new RegExp(String.raw`\b(${MENTION.join("|")})s?[\s-]*free\b`, "gi");
const ALLERGY_PATTERN = new RegExp(String.raw`\b(${MENTION.join("|")})s?\s+(?:allergy|allergic|intoleran\w+)`, "gi");

/** Finds exclusions a user states in a message: "no peanuts", "gluten free", "allergic to soy and dairy". */
export function allergensMentioned(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(MENTION_PATTERN)) found.push(...m[1]!.split(/\s*(?:,|\band\b|\bor\b|&|\baur\b)\s*/));
  for (const m of text.matchAll(FREE_PATTERN)) found.push(m[1]!);
  for (const m of text.matchAll(ALLERGY_PATTERN)) found.push(m[1]!);
  return normalizeAllergens(found.filter(Boolean));
}
