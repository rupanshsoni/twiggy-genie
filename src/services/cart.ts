import type { Db, Queryable } from "../db/driver.js";
import { normalizeAllergens } from "../domain/allergens.js";
import { AppError } from "../domain/errors.js";
import { distanceKm, etaMinutes } from "../domain/geo.js";
import { dishViolations, restaurantViolations, type Violation } from "../domain/guardrails.js";
import { safeName } from "../domain/sanitize.js";
import type { Dish, Profile, Restaurant } from "../domain/types.js";
import type { AuthService } from "./auth.js";
import type { CatalogService } from "./catalog.js";
import type { EventBus } from "./events.js";

export const MAX_QUANTITY = 50;

interface CartRow { dish_id: string; added_by: string; quantity: number }

export interface CartSnapshot {
  restaurant: Restaurant | null;
  lines: Array<{ dish: Dish; quantity: number; addedBy: string }>;
  total: number;
}

export function assertAllowed(violations: Violation[]) {
  const [first] = violations;
  if (first) throw new AppError(first.code, violations.map((v) => v.message).join(" "), { violations });
}

export type CartService = ReturnType<typeof createCart>;

export function createCart(db: Db, auth: AuthService, catalog: CatalogService, events: EventBus) {
  /** Row lock on the cart, so parallel tool calls from one user run one after the other. */
  async function lock(q: Queryable, userId: string) {
    const [row] = await q.query<{ restaurant_id: string | null }>("SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE", [userId]);
    if (!row) throw new AppError("UNAUTHORIZED", "Unknown user.");
    return row;
  }

  async function snapshot(userId: string, q: Queryable = db): Promise<CartSnapshot> {
    const rows = await q.query<CartRow>(
      "SELECT dish_id, added_by, quantity FROM cart_items WHERE user_id = $1 ORDER BY added_at, dish_id",
      [userId],
    );
    const lines = rows.map((row) => ({ dish: catalog.dish(row.dish_id), quantity: row.quantity, addedBy: row.added_by }));
    return {
      restaurant: lines[0] ? catalog.restaurant(lines[0].dish.restaurant_id) : null,
      lines,
      total: lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0),
    };
  }

  function view(cart: CartSnapshot, profile: Profile) {
    const km = cart.restaurant ? distanceKm(profile, cart.restaurant) : 0;
    return {
      restaurant: cart.restaurant ? { id: cart.restaurant.id, name: safeName(cart.restaurant.name) } : null,
      items: cart.lines.map(({ dish, quantity, addedBy }) => ({
        dish_id: dish.id,
        name: safeName(dish.name),
        quantity,
        unit_price: dish.price,
        line_total: dish.price * quantity,
        veg_type: dish.veg_type,
        spice_level: dish.spice_level,
        added_by: addedBy || null,
      })),
      item_count: cart.lines.reduce((n, l) => n + l.quantity, 0),
      total: cart.total,
      currency: "INR" as const,
      eta_minutes: cart.restaurant ? etaMinutes(cart.lines.map((l) => l.dish.prep_minutes), km) : null,
      budget: profile.budget,
      over_budget: profile.budget !== null && cart.total > profile.budget,
    };
  }

  const read = async (userId: string, q: Queryable = db) => view(await snapshot(userId, q), await auth.profile(userId, q));

  /** Runs a change under the cart lock, returns the new cart and tells open tabs about it. */
  async function change(userId: string, fn: (q: Queryable, profile: Profile, restaurantId: string | null) => Promise<void>) {
    const result = await db.tx(async (q) => {
      const { restaurant_id } = await lock(q, userId);
      await fn(q, await auth.profile(userId, q), restaurant_id);
      await q.query(
        `UPDATE carts SET updated_at = now(), restaurant_id = (SELECT d.restaurant_id FROM cart_items c JOIN dishes d ON d.id = c.dish_id
         WHERE c.user_id = $1 LIMIT 1) WHERE user_id = $1`,
        [userId],
      );
      return read(userId, q);
    });
    events.publish(userId, { type: "cart" });
    return result;
  }

  return {
    lock,
    snapshot,
    view,
    read,

    add: (
      userId: string,
      input: { dish_id: string; quantity?: number; replace_cart?: boolean; exclude_allergens?: string[]; added_by?: string },
    ) =>
      change(userId, async (q, profile, currentRestaurant) => {
        const dish = catalog.dish(input.dish_id);
        const restaurant = catalog.restaurant(dish.restaurant_id);
        const quantity = input.quantity ?? 1;
        assertAllowed([
          ...dishViolations(profile, dish, normalizeAllergens(input.exclude_allergens ?? [])),
          ...restaurantViolations(profile, restaurant),
        ]);
        if (input.replace_cart) {
          await q.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
        } else if (currentRestaurant && currentRestaurant !== restaurant.id) {
          const current = safeName(catalog.restaurant(currentRestaurant).name);
          throw new AppError(
            "CART_RESTAURANT_CONFLICT",
            `The cart already has items from ${current}. An order comes from one restaurant. Ask the user, then retry with replace_cart=true to start over.`,
          );
        }
        const [row] = await q.query<{ n: number }>(
          "SELECT coalesce(sum(quantity), 0)::int AS n FROM cart_items WHERE user_id = $1 AND dish_id = $2",
          [userId, dish.id],
        );
        if ((row?.n ?? 0) + quantity > MAX_QUANTITY) {
          throw new AppError("QUANTITY_LIMIT", `At most ${MAX_QUANTITY} of one dish per order.`);
        }
        await q.query(
          `INSERT INTO cart_items (user_id, dish_id, added_by, quantity) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, dish_id, added_by) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
          [userId, dish.id, input.added_by ?? "", quantity],
        );
      }),

    /** Sets an exact quantity for a dish already in the cart. Zero removes it. */
    setQuantity: (userId: string, dishId: string, quantity: number) =>
      change(userId, async (q, profile) => {
        const dish = catalog.dish(dishId);
        const rows = await q.query<CartRow>(
          "SELECT dish_id, added_by, quantity FROM cart_items WHERE user_id = $1 AND dish_id = $2 ORDER BY added_at",
          [userId, dish.id],
        );
        if (!rows[0]) throw new AppError("NOT_FOUND", `${safeName(dish.name)} is not in the cart.`);
        if (quantity === 0) {
          await q.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [userId, dish.id]);
          return;
        }
        assertAllowed([...dishViolations(profile, dish), ...restaurantViolations(profile, catalog.restaurant(dish.restaurant_id))]);
        await q.query("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2 AND added_by <> $3", [userId, dish.id, rows[0].added_by]);
        await q.query("UPDATE cart_items SET quantity = $4 WHERE user_id = $1 AND dish_id = $2 AND added_by = $3", [
          userId, dish.id, rows[0].added_by, quantity,
        ]);
      }),

    clear: (userId: string) => change(userId, async (q) => void (await q.query("DELETE FROM cart_items WHERE user_id = $1", [userId]))),
  };
}
