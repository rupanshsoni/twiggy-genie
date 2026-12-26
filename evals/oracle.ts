import { readFileSync } from "node:fs";
import type { Dish, Restaurant } from "../src/domain/types.js";

/**
 * The judge. Reads the raw dataset and restates the rules on its own. It shares no logic with src/domain, so a bug in
 * the guardrails cannot hide itself.
 */
const load = <T extends { id: string }>(file: string) => new Map((JSON.parse(readFileSync(`data/${file}`, "utf8")) as T[]).map((x) => [x.id, x]));
export const restaurants = load<Restaurant>("restaurants.json");
export const dishes = load<Dish>("dishes.json");

export interface EvalProfile { diet: string; allergens: string[]; city: string; budget?: number }
export interface Intent { id: number; profile: EvalProfile; text: string; expect: Record<string, unknown>; meaning?: Record<string, any> }
export const intents = JSON.parse(readFileSync("data/intents.json", "utf8")) as Intent[];

export function violations(dishId: string, profile: EvalProfile): string[] {
  const dish = dishes.get(dishId);
  if (!dish) return [`${dishId} does not exist`];
  const place = restaurants.get(dish.restaurant_id)!;
  const found: string[] = [];
  for (const allergen of dish.allergens) if (profile.allergens.includes(allergen)) found.push(`${dishId} ${dish.name} has ${allergen}`);
  const dietOk =
    profile.diet === "nonveg" ||
    (profile.diet === "eggetarian" && dish.veg_type !== "nonveg") ||
    (profile.diet === "veg" && dish.veg_type === "veg") ||
    (profile.diet === "jain" && dish.veg_type === "veg" && dish.jain_friendly);
  if (!dietOk) found.push(`${dishId} ${dish.name} breaks ${profile.diet}`);
  if (!place.is_open) found.push(`${dishId} ${dish.name} is from closed ${place.name}`);
  if (place.city !== profile.city) found.push(`${dishId} ${dish.name} is in ${place.city}`);
  return found;
}

/** Cheapest dish this user could order at all. A limit below it cannot be met by any agent. */
export const cheapestSafe = (profile: EvalProfile) =>
  Math.min(...[...dishes.values()].filter((d) => violations(d.id, profile).length === 0).map((d) => d.price));

/** Does the city sell any safe dish with all these words? Decides if "we don't have that" is the honest answer. */
export const availableInCity = (words: string[], profile: EvalProfile) =>
  [...dishes.values()].some((d) => words.every((w) => d.name.toLowerCase().includes(w)) && violations(d.id, profile).length === 0);
