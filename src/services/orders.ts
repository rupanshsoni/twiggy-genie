import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import type { Db, Queryable } from "../db/driver.js";
import { AppError } from "../domain/errors.js";
import { distanceKm, etaMinutes } from "../domain/geo.js";
import { safeName } from "../domain/sanitize.js";
import { ORDER_FLOW, type OrderStatus, type Profile } from "../domain/types.js";
import type { CartSnapshot } from "./cart.js";
import type { CatalogService } from "./catalog.js";
import type { EventBus } from "./events.js";

interface OrderRow {
  id: string;
  user_id: string;
  restaurant_id: string;
  status: OrderStatus;
  total: number;
  eta_minutes: number;
  address: string;
  placed_at: Date;
  next_transition_at: Date | null;
}
interface ItemRow { order_id: string; dish_id: string; name: string; price: number; quantity: number; added_by: string }

const CANCELLABLE: OrderStatus[] = ["PLACED", "ACCEPTED"];

const nextStatus = (status: OrderStatus): OrderStatus | null => ORDER_FLOW[ORDER_FLOW.indexOf(status as never) + 1] ?? null;
const stageMs = (status: OrderStatus) => (config.simStageSeconds[ORDER_FLOW.indexOf(status as never)] ?? 0) * 1000;

export type OrderService = ReturnType<typeof createOrders>;

export function createOrders(db: Db, catalog: CatalogService, events: EventBus) {
  /**
   * Until when some order can still be moving. After that the ticker leaves the database alone, so a serverless Postgres
   * can go to sleep. A new process first assumes there are orders from before it started.
   */
  let busyUntil = 0;
  const expectOrders = () => { busyUntil = Date.now() + config.simStageSeconds.reduce((a, b) => a + b, 0) * 1000 + 60_000; };
  expectOrders();

  /**
   * Moves one order through every stage that is due. The WHERE clause on the old status makes each step happen once even
   * if the ticker and a track_order call race. Stage times come from the schedule, so a sleeping server catches up.
   */
  async function advance(order: OrderRow, now = Date.now()): Promise<OrderRow> {
    let current = order;
    while (current.next_transition_at && current.next_transition_at.getTime() <= now) {
      const next = nextStatus(current.status);
      if (!next) break;
      const at = current.next_transition_at;
      const due = next === "DELIVERED" ? null : new Date(at.getTime() + stageMs(next));
      const [updated] = await db.query<OrderRow>(
        `WITH moved AS (UPDATE orders SET status = $2, next_transition_at = $3 WHERE id = $1 AND status = $4 RETURNING *),
              logged AS (INSERT INTO order_events (order_id, status, at) SELECT id, status, $5 FROM moved)
         SELECT * FROM moved`,
        [current.id, next, due, current.status, at],
      );
      if (!updated) return (await find(current.user_id, current.id))!;
      current = updated;
      events.publish(current.user_id, {
        type: "order", order_id: current.id, status: next, restaurant: safeName(catalog.restaurant(current.restaurant_id).name),
      });
    }
    return current;
  }

  const find = async (userId: string, orderId?: string): Promise<OrderRow | undefined> =>
    (
      await db.query<OrderRow>(
        "SELECT * FROM orders WHERE user_id = $1 AND ($2::text IS NULL OR id = $2) ORDER BY placed_at DESC LIMIT 1",
        [userId, orderId ?? null],
      )
    )[0];

  async function require(userId: string, orderId?: string) {
    const row = await find(userId, orderId);
    // Same answer for "missing" and "someone else's", so ids cannot be probed.
    if (!row) throw new AppError("NOT_FOUND", orderId ? `You have no order ${safeName(orderId)}.` : "You have no orders yet.");
    return advance(row);
  }

  async function view(row: OrderRow) {
    const [items, timeline] = await Promise.all([
      db.query<ItemRow>("SELECT * FROM order_items WHERE order_id = $1 ORDER BY dish_id", [row.id]),
      db.query<{ status: OrderStatus; at: Date }>("SELECT status, at FROM order_events WHERE order_id = $1 ORDER BY at", [row.id]),
    ]);
    return {
      order_id: row.id,
      status: row.status,
      restaurant: { id: row.restaurant_id, name: safeName(catalog.restaurant(row.restaurant_id).name) },
      items: items.map((i) => ({ dish_id: i.dish_id, name: safeName(i.name), quantity: i.quantity, unit_price: i.price, added_by: i.added_by || null })),
      total: row.total,
      currency: "INR" as const,
      delivery_address: row.address,
      eta_minutes: row.eta_minutes,
      placed_at: row.placed_at.toISOString(),
      timeline: timeline.map((t) => ({ status: t.status, at: t.at.toISOString() })),
      can_cancel: CANCELLABLE.includes(row.status),
    };
  }

  return {
    async create(q: Queryable, userId: string, profile: Profile, cart: CartSnapshot) {
      expectOrders();
      const id = `ORD-${randomBytes(5).toString("hex").toUpperCase()}`;
      const now = new Date();
      const restaurant = cart.restaurant!;
      const eta = etaMinutes(cart.lines.map((l) => l.dish.prep_minutes), distanceKm(profile, restaurant));
      await q.query(
        `INSERT INTO orders (id, user_id, restaurant_id, status, total, eta_minutes, address, placed_at, next_transition_at)
         VALUES ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8)`,
        [id, userId, restaurant.id, cart.total, eta, profile.address, now, new Date(now.getTime() + stageMs("PLACED"))],
      );
      for (const line of cart.lines) {
        await q.query("INSERT INTO order_items (order_id, dish_id, added_by, name, price, quantity) VALUES ($1,$2,$3,$4,$5,$6)", [
          id, line.dish.id, line.addedBy, line.dish.name, line.dish.price, line.quantity,
        ]);
      }
      await q.query("INSERT INTO order_events (order_id, status, at) VALUES ($1,'PLACED',$2)", [id, now]);
      return id;
    },

    track: async (userId: string, orderId?: string) => view(await require(userId, orderId)),

    async cancel(userId: string, orderId: string) {
      const row = await require(userId, orderId);
      const [cancelled] = await db.query<OrderRow>(
        `WITH moved AS (UPDATE orders SET status = 'CANCELLED', next_transition_at = NULL
                        WHERE id = $1 AND status IN ('PLACED','ACCEPTED') RETURNING *),
              logged AS (INSERT INTO order_events (order_id, status, at) SELECT id, status, now() FROM moved)
         SELECT * FROM moved`,
        [row.id],
      );
      if (!cancelled) {
        const latest = (await find(userId, row.id))!;
        throw new AppError("NOT_CANCELLABLE", `Order ${row.id} is ${latest.status} and can no longer be cancelled.`, { status: latest.status });
      }
      events.publish(userId, { type: "order", order_id: row.id, status: "CANCELLED", restaurant: safeName(catalog.restaurant(row.restaurant_id).name) });
      return view(cancelled);
    },

    /** Recent orders plus the user's "usual": the restaurant and dishes they order most. */
    async history(userId: string, options: { limit?: number; restaurant?: string } = {}) {
      const rows = await db.query<OrderRow>("SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 50", [userId]);
      const wanted = options.restaurant?.toLowerCase();
      const matching = rows.filter((r) => !wanted || catalog.restaurant(r.restaurant_id).name.toLowerCase().includes(wanted));
      const good = matching.filter((r) => r.status !== "CANCELLED");

      const visits = new Map<string, number>();
      for (const r of good) visits.set(r.restaurant_id, (visits.get(r.restaurant_id) ?? 0) + 1);
      // Rows are newest first and Map keeps insertion order, so a tie goes to the more recent restaurant.
      const [favourite] = [...visits].sort((a, b) => b[1] - a[1]);

      let usual = null;
      if (favourite) {
        const [restaurantId, count] = favourite;
        const items = await db.query<{ dish_id: string; name: string; times: number; quantity: number }>(
          `SELECT i.dish_id, i.name, count(DISTINCT o.id)::int AS times, round(avg(i.quantity))::int AS quantity
           FROM order_items i JOIN orders o ON o.id = i.order_id
           WHERE o.user_id = $1 AND o.restaurant_id = $2 AND o.status <> 'CANCELLED' AND i.added_by = ''
           GROUP BY i.dish_id, i.name ORDER BY times DESC, max(o.placed_at) DESC LIMIT 3`,
          [userId, restaurantId],
        );
        const top = items[0]?.times ?? 0;
        usual = {
          restaurant: { id: restaurantId, name: safeName(catalog.restaurant(restaurantId).name), is_open: catalog.restaurant(restaurantId).is_open },
          times_ordered: count,
          dishes: items.filter((i) => i.times === top).map((i) => ({ ...i, name: safeName(i.name) })),
        };
      }
      return { orders: await Promise.all(matching.slice(0, options.limit ?? 5).map(view)), usual };
    },

    /** False when every order must be finished, so there is nothing to ask the database. */
    mayBeMoving: (now = Date.now()) => now < busyUntil,

    /** One simulator tick: advances every order that is due. */
    async tick(now = Date.now()) {
      const due = await db.query<OrderRow>("SELECT * FROM orders WHERE next_transition_at <= $1 ORDER BY next_transition_at LIMIT 200", [new Date(now)]);
      for (const order of due) await advance(order, now);
      return due.length;
    },
  };
}

export function startSimulator(orders: OrderService) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || !orders.mayBeMoving()) return;
    busy = true;
    try {
      await orders.tick();
    } catch (err) {
      console.error("simulator tick failed:", (err as Error).message);
    } finally {
      busy = false;
    }
  }, 1000);
  timer.unref();
  return () => clearInterval(timer);
}
