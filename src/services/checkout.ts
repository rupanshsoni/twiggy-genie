import { createHash, randomBytes } from "node:crypto";
import { config } from "../config.js";
import type { Db, Queryable } from "../db/driver.js";
import { normalizeAllergens } from "../domain/allergens.js";
import { AppError } from "../domain/errors.js";
import { dishViolations, restaurantViolations } from "../domain/guardrails.js";
import { safeName } from "../domain/sanitize.js";
import type { Profile } from "../domain/types.js";
import type { AuthService } from "./auth.js";
import { assertAllowed, type CartService, type CartSnapshot } from "./cart.js";
import type { EventBus } from "./events.js";
import type { OrderService } from "./orders.js";

interface ConfirmationRow {
  id: string;
  fingerprint: string;
  total: number;
  step: 1 | 2;
  needs_second: boolean;
  expired: boolean;
  used_at: Date | null;
  order_id: string | null;
}

/** Identifies exactly what the user saw: dishes, quantities, prices and where it goes. */
function fingerprint(cart: CartSnapshot, profile: Profile) {
  const lines = cart.lines.map((l) => `${l.dish.id}x${l.quantity}@${l.dish.price}`).sort();
  return createHash("sha256").update(JSON.stringify([cart.restaurant?.id, lines, profile.city, profile.address])).digest("hex");
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export type CheckoutService = ReturnType<typeof createCheckout>;

/**
 * preview -> confirmation id -> place. Consent is a database row, not a sentence in a prompt: a model that is confused
 * or manipulated can ask for an order, but it cannot invent the row.
 */
export function createCheckout(db: Db, auth: AuthService, cart: CartService, orders: OrderService, events: EventBus) {
  async function issue(q: Queryable, userId: string, c: { fingerprint: string; total: number; step: 1 | 2; needsSecond: boolean }) {
    const id = `cnf_${randomBytes(18).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + config.confirmationTtlSeconds * 1000);
    await q.query(
      "INSERT INTO confirmations (id, user_id, fingerprint, total, step, needs_second, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [id, userId, c.fingerprint, c.total, c.step, c.needsSecond, expiresAt],
    );
    return { id, expiresAt: expiresAt.toISOString() };
  }

  function validate(snapshot: CartSnapshot, profile: Profile, extraAllergens: string[] = []) {
    if (!snapshot.restaurant) throw new AppError("CART_EMPTY", "The cart is empty. Add a dish first.");
    assertAllowed([
      ...restaurantViolations(profile, snapshot.restaurant),
      ...snapshot.lines.flatMap((l) => dishViolations(profile, l.dish, extraAllergens)),
    ]);
  }

  /** Why this order needs a second yes. Empty for an ordinary order. */
  function extraReasons(total: number, profile: Profile): string[] {
    const reasons = [];
    if (total > config.highValueThreshold) reasons.push(`The total ${rupees(total)} is above ${rupees(config.highValueThreshold)}.`);
    if (profile.budget !== null && total > profile.budget) reasons.push(`The total ${rupees(total)} is above the user's budget of ${rupees(profile.budget)}.`);
    return reasons;
  }

  return {
    preview: (userId: string, input: { max_total?: number; exclude_allergens?: string[] } = {}) =>
      db.tx(async (q) => {
        await cart.lock(q, userId);
        const profile = await auth.profile(userId, q);
        const snapshot = await cart.snapshot(userId, q);
        validate(snapshot, profile, normalizeAllergens(input.exclude_allergens ?? []));
        if (input.max_total !== undefined && snapshot.total > input.max_total) {
          throw new AppError(
            "BUDGET_EXCEEDED",
            `The cart total ${rupees(snapshot.total)} is above the limit of ${rupees(input.max_total)} for this order. Remove or swap something first.`,
            { total: snapshot.total, max_total: input.max_total },
          );
        }
        const reasons = extraReasons(snapshot.total, profile);
        const confirmation = await issue(q, userId, {
          fingerprint: fingerprint(snapshot, profile), total: snapshot.total, step: 1, needsSecond: reasons.length > 0,
        });
        return {
          confirmation_id: confirmation.id,
          expires_at: confirmation.expiresAt,
          cart: cart.view(snapshot, profile),
          delivery_address: profile.address,
          needs_second_confirmation: reasons.length > 0,
          warnings: reasons,
          next_step: "Show this preview to the user and wait for a clear yes. Only then call place_order with confirmation_id.",
        };
      }),

    async place(userId: string, confirmationId: string) {
      const outcome = await db.tx(async (q) => {
        await cart.lock(q, userId);
        const [row] = await q.query<ConfirmationRow>(
          `SELECT id, fingerprint, total, step, needs_second, expires_at <= now() AS expired, used_at, order_id
           FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [confirmationId, userId],
        );
        if (!row) throw new AppError("CONFIRMATION_INVALID", "This confirmation id is not valid. Call preview_order and ask the user first.");
        if (row.used_at) {
          throw new AppError(
            "CONFIRMATION_USED",
            row.order_id ? `This confirmation was already used for order ${row.order_id}.` : "This confirmation id is no longer valid. Call preview_order again.",
            { order_id: row.order_id },
          );
        }
        if (row.expired) throw new AppError("CONFIRMATION_EXPIRED", "This confirmation has expired. Call preview_order and ask the user again.");

        // The profile, cart or restaurant may have changed since the preview, so every rule runs again.
        const profile = await auth.profile(userId, q);
        const snapshot = await cart.snapshot(userId, q);
        validate(snapshot, profile);
        if (fingerprint(snapshot, profile) !== row.fingerprint) {
          throw new AppError("CART_CHANGED", "The cart or address changed after the preview. Call preview_order and ask the user again.");
        }

        const reasons = extraReasons(snapshot.total, profile);
        if ((reasons.length > 0 || row.needs_second) && row.step === 1) {
          await q.query("UPDATE confirmations SET used_at = now() WHERE id = $1", [row.id]);
          const second = await issue(q, userId, { fingerprint: row.fingerprint, total: row.total, step: 2, needsSecond: true });
          return { second, reasons, total: snapshot.total };
        }

        const orderId = await orders.create(q, userId, profile, snapshot);
        // Consent covers one order. Retire every other open confirmation with it.
        await q.query("UPDATE confirmations SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [userId]);
        await q.query("UPDATE confirmations SET order_id = $2 WHERE id = $1", [row.id, orderId]);
        await q.query("DELETE FROM cart_items WHERE user_id = $1", [userId]);
        await q.query("UPDATE carts SET restaurant_id = NULL, updated_at = now() WHERE user_id = $1", [userId]);
        return { orderId, restaurant: safeName(snapshot.restaurant!.name) };
      });

      if ("second" in outcome) {
        // Thrown after commit: the first id is spent and the second one exists.
        throw new AppError(
          "SECOND_CONFIRMATION_REQUIRED",
          `No order was placed. ${outcome.reasons!.join(" ")} Ask the user once more. If they say yes again, call place_order with the new confirmation_id.`,
          { confirmation_id: outcome.second!.id, expires_at: outcome.second!.expiresAt, reasons: outcome.reasons, total: outcome.total },
        );
      }
      events.publish(userId, { type: "cart" });
      events.publish(userId, { type: "order", order_id: outcome.orderId, status: "PLACED", restaurant: outcome.restaurant });
      return orders.track(userId, outcome.orderId);
    },
  };
}
