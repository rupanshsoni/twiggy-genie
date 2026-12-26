import { randomInt } from "node:crypto";
import type { Db } from "../db/driver.js";
import { AppError } from "../domain/errors.js";
import { safeName } from "../domain/sanitize.js";
import type { AuthService } from "./auth.js";
import type { CartService } from "./cart.js";
import type { CatalogService } from "./catalog.js";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

export type GroupService = ReturnType<typeof createGroups>;

/**
 * Group orders: the host shares a link, friends add dishes to the host's cart, only the host can order.
 * Friends' dishes pass the host's guardrails as well as the friend's own allergens.
 */
export function createGroups(db: Db, auth: AuthService, cart: CartService, catalog: CatalogService) {
  async function host(code: string) {
    const [row] = await db.query<{ host_user_id: string }>(
      "SELECT host_user_id FROM group_sessions WHERE code = $1 AND expires_at > now()",
      [code.toUpperCase()],
    );
    if (!row) throw new AppError("NOT_FOUND", "This group link has expired or does not exist.");
    return row.host_user_id;
  }

  return {
    async open(userId: string) {
      const [existing] = await db.query<{ code: string; expires_at: Date }>(
        "SELECT code, expires_at FROM group_sessions WHERE host_user_id = $1 AND expires_at > now() + interval '30 minutes' LIMIT 1",
        [userId],
      );
      if (existing) return { code: existing.code, expires_at: existing.expires_at.toISOString() };
      const code = newCode();
      const expiresAt = new Date(Date.now() + 3 * 3_600_000);
      await db.query("INSERT INTO group_sessions (code, host_user_id, expires_at) VALUES ($1,$2,$3)", [code, userId, expiresAt]);
      return { code, expires_at: expiresAt.toISOString() };
    },

    close: (userId: string) => db.query("DELETE FROM group_sessions WHERE host_user_id = $1", [userId]),

    /** What a friend sees. Never exposes the host's address, email or budget. */
    async view(code: string) {
      const hostId = await host(code);
      const [user, profile, current] = await Promise.all([auth.user(hostId), auth.profile(hostId), cart.read(hostId)]);
      const menu = current.restaurant ? catalog.menu(profile, current.restaurant.id, { orderable_only: true }) : null;
      return {
        host: user.name,
        city: profile.city,
        diet: profile.diet,
        cart: { restaurant: current.restaurant, items: current.items, total: current.total },
        dishes: menu?.dishes.map(({ id, name, price, veg_type, spice_level, allergens, rating }) => ({ id, name, price, veg_type, spice_level, allergens, rating })) ?? [],
      };
    },

    async add(code: string, input: { name: string; dish_id: string; quantity?: number; allergens?: string[] }) {
      const hostId = await host(code);
      const current = await cart.read(hostId);
      if (!current.restaurant) throw new AppError("CART_EMPTY", "The host has not picked a restaurant yet.");
      const name = safeName(input.name).slice(0, 24);
      if (!name) throw new AppError("INVALID_INPUT", "Enter your name.");
      await cart.add(hostId, { dish_id: input.dish_id, quantity: input.quantity, exclude_allergens: input.allergens, added_by: name });
    },
  };
}
