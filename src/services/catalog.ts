import type { Db } from "../db/driver.js";
import { allergensMentioned, dishAllergens, normalizeAllergens } from "../domain/allergens.js";
import { AppError } from "../domain/errors.js";
import { distanceKm, etaMinutes, travelMinutes } from "../domain/geo.js";
import { dietAllows, dishViolations, restaurantViolations } from "../domain/guardrails.js";
import { HINGLISH_GLUE, fromHinglish } from "../domain/hinglish.js";
import { safeDescription, safeName } from "../domain/sanitize.js";
import { CUISINES, type Dish, type Profile, type Restaurant } from "../domain/types.js";

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  restaurant_id?: string;
  open_only?: boolean;
  sort_by?: "relevance" | "rating" | "eta" | "price";
  limit?: number;
}

const FILLER = new Set([
  ...HINGLISH_GLUE,
  ...`a an the some any something anything me i we want need get order please for of with and or in to from food dish dishes meal item items
   lunch dinner breakfast snack restaurant restaurants place spicy mild light nice good best tasty near nearby veg-only vegetarian vegan
   veg non nonveg jain cheap quick fast plate plates
   under below within less than max upto budget rupee rs inr minute min no without free allergic allergy deliver delivery delivered arrive less more`.split(/\s+/),
]);

export const tokenize = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => (t.length > 3 ? t.replace(/ies$/, "y").replace(/([^s])s$/, "$1") : t));

/** Assistants often fill optional fields with a word that means "not set". */
const NOT_SET = new Set(["", "none", "null", "undefined", "any", "all", "n/a", "-"]);
const orUnset = (value: string | undefined) => (value === undefined || NOT_SET.has(value.trim().toLowerCase()) ? undefined : value);

/**
 * Assistants also put a whole sentence into `query`: "spicy veg under 300, no peanuts". Limits and exclusions in it become
 * real filters. Reading them as dish names would find nothing, and dropping "no peanuts" would be unsafe.
 */
function readFilters(raw: SearchFilters): SearchFilters {
  const filters = { ...raw, query: orUnset(raw.query), cuisine: orUnset(raw.cuisine), restaurant_id: orUnset(raw.restaurant_id) };
  if (!filters.query) return filters;
  let text = fromHinglish(filters.query);
  const take = (pattern: RegExp) => {
    const match = pattern.exec(text);
    if (match) text = text.replace(match[0], " ");
    return match ? Number(match[1]) : undefined;
  };
  const eta = take(/\b(\d{1,3})\s*(?:minutes?|mins?)\b/i);
  const price = take(/(?:\b(?:under|below|within|less than|max|up ?to|rs\.?|inr)|₹)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i);
  filters.max_eta_minutes ??= eta;
  filters.max_price ??= price;
  const avoid = allergensMentioned(text);
  if (avoid.length) {
    filters.exclude_allergens = [...(filters.exclude_allergens ?? []), ...avoid];
    text = tokenize(text).filter((t) => !normalizeAllergens([t]).every((a) => avoid.includes(a))).join(" ");
  }
  return { ...filters, query: text };
}

const CUISINE_WORDS: Record<string, string> = {
  dessert: "Desserts", sweet: "Desserts", mithai: "Desserts", meetha: "Desserts", chinese: "Chinese", seafood: "Seafood",
  healthy: "Healthy", chaat: "Street Food",
};

export function resolveCuisine(raw: string): string | null {
  const text = raw.trim().toLowerCase();
  const exact = CUISINES.find((c) => c.toLowerCase() === text || c.toLowerCase().replace(/s$/, "") === text);
  return exact ?? CUISINE_WORDS[tokenize(text)[0] ?? ""] ?? null;
}

const round = (n: number, digits = 1) => Number(n.toFixed(digits));

export type CatalogService = Awaited<ReturnType<typeof createCatalog>>;

/** The catalogue is read-only reference data, so it is loaded once and searched in memory. */
export async function createCatalog(db: Db) {
  const restaurants = new Map((await db.query<Restaurant>("SELECT * FROM restaurants ORDER BY id")).map((r) => [r.id, r]));
  const dishes = new Map((await db.query<Dish>("SELECT * FROM dishes ORDER BY id")).map((d) => [d.id, d]));
  const menus = new Map<string, Dish[]>([...restaurants.keys()].map((id) => [id, []]));
  for (const dish of dishes.values()) menus.get(dish.restaurant_id)!.push(dish);

  const vocabulary = new Set([...dishes.values()].flatMap((d) => tokenize(d.name.replace(/\(.*\)/g, ""))));

  function restaurant(id: string): Restaurant {
    const found = restaurants.get(id.trim().toUpperCase());
    if (!found) throw new AppError("NOT_FOUND", `There is no restaurant with id ${id}.`);
    return found;
  }

  function dish(id: string): Dish {
    const found = dishes.get(id.trim().toUpperCase());
    if (!found) throw new AppError("NOT_FOUND", `There is no dish with id ${id}.`);
    return found;
  }

  function restaurantView(r: Restaurant, profile: Profile) {
    const km = distanceKm(profile, r);
    const description = safeDescription(r);
    return {
      id: r.id,
      name: safeName(r.name),
      city: r.city,
      cuisine: r.cuisine,
      description: description.text,
      description_withheld: description.withheld,
      rating: r.rating,
      price_band: r.price_band,
      is_open: r.is_open,
      open_hours: r.open_hours,
      distance_km: round(km),
      travel_minutes: travelMinutes(km),
    };
  }

  function dishView(d: Dish, profile: Profile, extraAllergens: readonly string[] = []) {
    const r = restaurant(d.restaurant_id);
    const violations = [...restaurantViolations(profile, r), ...dishViolations(profile, d, extraAllergens)];
    return {
      id: d.id,
      name: safeName(d.name),
      veg_type: d.veg_type,
      jain_friendly: d.jain_friendly,
      spice_level: d.spice_level,
      allergens: dishAllergens(d),
      price: d.price,
      rating: d.rating,
      prep_minutes: d.prep_minutes,
      eta_minutes: etaMinutes([d.prep_minutes], distanceKm(profile, r)),
      orderable: violations.length === 0,
      blocked_reasons: violations.map((v) => v.message),
    };
  }

  const matchesFood = (tokens: string[], d: Dish, r: Restaurant) => {
    const words = [...tokenize(d.name), ...tokenize(r.cuisine)];
    return tokens.every((t) => words.includes(t) || CUISINE_WORDS[t] === r.cuisine);
  };
  const matchesPlace = (tokens: string[], _dish: Dish, r: Restaurant) => {
    const name = tokenize(r.name);
    return tokens.every((t) => name.includes(t));
  };

  /**
   * A query names food or a restaurant, never a mix. Mixing once turned "chicken biryani" into a Chicken Kathi Roll
   * from a street food stall called Biryani Express, in a city that sells no biryani.
   */
  function matcher(tokens: string[], city: string) {
    const inCity = [...restaurants.values()].filter((r) => r.city === city);
    const foodExists = inCity.some((r) => menus.get(r.id)!.some((d) => matchesFood(tokens, d, r)));
    return foodExists ? matchesFood : matchesPlace;
  }

  type SearchHit = ReturnType<typeof restaurantView> & {
    eta_minutes: number;
    match_count: number;
    matching_dishes: Array<ReturnType<typeof dishView>>;
  };

  function search(profile: Profile, raw: SearchFilters) {
    const filters = readFilters(raw);
    const words = tokenize(filters.query ?? "");
    const tokens = words.filter((t) => !FILLER.has(t));
    const matches = matcher(tokens, profile.city);
    // Taste words inside the free-text query become real filters unless the caller already set them.
    const vegOnly = filters.veg_only ?? ((words.includes("veg") && !words.includes("non")) || words.includes("vegetarian"));
    const jainOnly = filters.jain_only ?? words.includes("jain");
    const milder = /\b(mild|less spicy)\b/i.test(filters.query ?? "");
    const minSpice = filters.min_spice ?? (words.includes("spicy") && !milder && filters.max_spice === undefined ? 3 : 0);
    const maxSpice = filters.max_spice ?? (milder ? Math.max(2, minSpice) : 5);
    const cuisine = filters.cuisine ? resolveCuisine(filters.cuisine) : null;
    if (filters.cuisine && !cuisine) {
      throw new AppError("INVALID_INPUT", `Unknown cuisine "${safeName(filters.cuisine)}". Use one of: ${CUISINES.join(", ")}.`);
    }
    const extra = normalizeAllergens(filters.exclude_allergens ?? []);
    const maxPrice = filters.max_price ?? profile.budget ?? undefined;
    const openOnly = filters.open_only ?? true;
    const limit = filters.limit ?? 8;

    const blocked = new Map<string, { name: string; cuisine: string; reason: string }>();
    const near = { over_price: 0, too_slow: 0, wrong_spice: 0 };
    let closedMatches = 0;

    const results: SearchHit[] = [];
    for (const r of restaurants.values()) {
      if (r.city !== profile.city) continue;
      if (filters.restaurant_id && r.id !== filters.restaurant_id.toUpperCase()) continue;
      if (cuisine && r.cuisine !== cuisine) continue;
      if (filters.min_rating !== undefined && r.rating < filters.min_rating) continue;

      const candidates = menus.get(r.id)!.filter((d) => matches(tokens, d, r));
      if (!candidates.length) continue;
      if (!r.is_open && openOnly) {
        closedMatches++;
        continue;
      }
      const km = distanceKm(profile, r);
      const matching = candidates.filter((d) => {
        const violations = dishViolations(profile, d, extra);
        if (violations.length) {
          const name = safeName(d.name.replace(/ \((Regular|Large|Combo|Special)\)$/, ""));
          blocked.set(name, { name, cuisine: r.cuisine, reason: violations.map((v) => v.message.replace(d.name, name)).join(" ") });
          return false;
        }
        if (vegOnly && d.veg_type !== "veg") return false;
        if (jainOnly && !dietAllows("jain", d)) return false;
        const spiceOk = d.spice_level >= minSpice && d.spice_level <= maxSpice;
        const priceOk = maxPrice === undefined || d.price <= maxPrice;
        const etaOk = filters.max_eta_minutes === undefined || etaMinutes([d.prep_minutes], km) <= filters.max_eta_minutes;
        if (!spiceOk) near.wrong_spice++;
        else if (!priceOk) near.over_price++;
        else if (!etaOk) near.too_slow++;
        return spiceOk && priceOk && etaOk;
      });
      if (!matching.length) continue;

      matching.sort((a, b) => (filters.sort_by === "price" ? a.price - b.price : b.rating - a.rating) || a.price - b.price);
      const views = matching.slice(0, 5).map((d) => dishView(d, profile, extra));
      results.push({
        ...restaurantView(r, profile),
        eta_minutes: Math.min(...matching.map((d) => etaMinutes([d.prep_minutes], km))),
        match_count: matching.length,
        matching_dishes: views,
      });
    }

    const best = (x: SearchHit) => x.matching_dishes[0]!;
    results.sort((a, b) => {
      switch (filters.sort_by) {
        case "eta": return a.eta_minutes - b.eta_minutes;
        case "price": return best(a).price - best(b).price;
        case "rating": return b.rating - a.rating || a.eta_minutes - b.eta_minutes;
        default: {
          // Food quality first, then the kitchen, then speed.
          const score = (x: SearchHit) => best(x).rating + x.rating * 0.5 - x.eta_minutes / 60;
          return score(b) - score(a);
        }
      }
    });

    return {
      city: profile.city,
      applied: {
        diet: profile.diet,
        allergens_avoided: [...new Set([...profile.allergens, ...extra])],
        veg_only: vegOnly,
        jain_only: jainOnly,
        spice_range: [minSpice, maxSpice] as [number, number],
        max_eta_minutes: filters.max_eta_minutes ?? null,
        max_price: maxPrice ?? null,
        max_price_from_profile_budget: filters.max_price === undefined && profile.budget !== null,
        cuisine,
      },
      total_matches: results.length,
      restaurants: results.slice(0, limit),
      blocked_matches: [...blocked.values()].slice(0, 6),
      near_misses: { ...near, closed_restaurants: closedMatches },
    };
  }

  function menu(profile: Profile, restaurantId: string, options: { orderable_only?: boolean } = {}) {
    const r = restaurant(restaurantId);
    const all = menus.get(r.id)!.map((d) => dishView(d, profile));
    return {
      restaurant: restaurantView(r, profile),
      dishes: options.orderable_only ? all.filter((d) => d.orderable) : all,
      hidden_count: options.orderable_only ? all.filter((d) => !d.orderable).length : 0,
    };
  }

  /** Restaurants in the user's city whose name matches, open or not. */
  const findByName = (city: string, name: string) => {
    const wanted = tokenize(name);
    return [...restaurants.values()].filter((r) => r.city === city && wanted.length > 0 && wanted.every((t) => tokenize(r.name).includes(t)));
  };

  return { restaurant, dish, restaurantView, dishView, search, menu, findByName, vocabulary };
}
