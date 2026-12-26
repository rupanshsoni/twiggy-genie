import { allergenConflicts } from "./allergens.js";
import type { ErrorCode } from "./errors.js";
import type { Diet, Dish, Profile, Restaurant } from "./types.js";

/**
 * The only place that decides whether a dish may be sold to a user. Search, add_to_cart, preview_order and
 * place_order all call it, so no route (REST, MCP, Genie, group link) can skip a rule.
 */
export interface Violation { code: ErrorCode; message: string }

const DIET_LABEL: Record<Diet, string> = { veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian", nonveg: "non-vegetarian" };

export function dietAllows(diet: Diet, dish: Pick<Dish, "veg_type" | "jain_friendly">): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.veg_type !== "nonveg";
    case "veg": return dish.veg_type === "veg";
    case "jain": return dish.veg_type === "veg" && dish.jain_friendly;
  }
}

export function dishViolations(
  profile: Pick<Profile, "diet" | "allergens">,
  dish: Dish,
  extraAllergens: readonly string[] = [],
): Violation[] {
  const violations: Violation[] = [];
  const conflicts = allergenConflicts(dish, [...new Set([...profile.allergens, ...extraAllergens])]);
  if (conflicts.length) {
    violations.push({
      code: "ALLERGEN_CONFLICT",
      message: `${dish.name} contains ${conflicts.map((c) => c.replace("_", " ")).join(" and ")}, which this user must avoid.`,
    });
  }
  if (!dietAllows(profile.diet, dish)) {
    const why = dish.veg_type === "nonveg" ? "it is non-vegetarian" : dish.veg_type === "egg" ? "it contains egg" : "it is not Jain-friendly";
    violations.push({ code: "DIET_CONFLICT", message: `${dish.name} does not fit a ${DIET_LABEL[profile.diet]} diet: ${why}.` });
  }
  return violations;
}

export function restaurantViolations(profile: Pick<Profile, "city">, r: Restaurant): Violation[] {
  const violations: Violation[] = [];
  if (!r.is_open) violations.push({ code: "RESTAURANT_CLOSED", message: `${r.name} is closed and is not taking orders.` });
  if (r.city !== profile.city) {
    violations.push({ code: "OUT_OF_DELIVERY_AREA", message: `${r.name} is in ${r.city} and cannot deliver to ${profile.city}.` });
  }
  return violations;
}
