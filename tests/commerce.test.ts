import { DEMO_PASSWORD } from "../src/services/auth.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { indiaHour } from "../src/services/suggestions.js";
import { type Twiggy, startTwiggy } from "./helpers.js";

let app: Twiggy;
beforeAll(async () => void (app = await startTwiggy()));
afterAll(() => app.stop());

const veg = { diet: "veg", city: "Bengaluru" };
async function placeOrder(token: string) {
  await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
  const { body } = await app.api("POST", "/api/orders/preview", token, {});
  return (await app.api("POST", "/api/orders", token, { confirmation_id: body.confirmation_id })).body;
}

describe("accounts", () => {
  const account = { name: "Asha", email: `asha-${Date.now()}@example.test`, password: "a-long-password", profile: { diet: "jain", allergens: ["Milk"], city: "Bangalore", budget: 400 } };
  it("signs up, logs in and keeps the session in an httpOnly cookie", async () => {
    const created = await app.api("POST", "/api/auth/signup", undefined, account);
    expect(created.status).toBe(201);
    expect(created.body.profile).toMatchObject({ diet: "jain", allergens: ["dairy"], city: "Bengaluru", budget: 400 });
    expect(created.headers.get("set-cookie")).toMatch(/twiggy_session=.+HttpOnly.*SameSite=Lax/i);
    expect((await app.api("POST", "/api/auth/signup", undefined, { ...account, email: account.email.toUpperCase() })).status).toBe(409);
    expect((await app.api("POST", "/api/auth/login", undefined, { email: account.email, password: "wrong-password" })).status).toBe(401);
    expect((await app.api("POST", "/api/auth/login", undefined, account)).status).toBe(200);
  });
  it("stores no plain secrets", async () => {
    const token = await app.evalToken(veg);
    const rows = JSON.stringify([await app.services.db.query("SELECT * FROM tokens"), await app.services.db.query("SELECT * FROM users")]);
    expect(rows).not.toContain(token);
    expect(rows).not.toContain(account.password);
  });
  it("logout ends the session", async () => {
    const res = await app.api("POST", "/api/auth/guest", undefined, veg);
    const session = decodeURIComponent(/twiggy_session=([^;]+)/.exec(res.headers.get("set-cookie")!)![1]!);
    expect((await app.api("GET", "/api/me", session)).status).toBe(200);
    await app.api("POST", "/api/auth/logout", session, {});
    expect((await app.api("GET", "/api/me", session)).status).toBe(401);
  });
  it("rejects bad input and missing auth", async () => {
    expect((await app.api("GET", "/api/cart")).status).toBe(401);
    expect((await app.api("POST", "/api/eval/token", undefined, { diet: "keto" })).status).toBe(400);
    expect((await app.api("POST", "/api/eval/token", undefined, { diet: "veg", city: "Paris" })).status).toBe(400);
  });
});

describe("isolation", () => {
  it("users never see or touch each other's carts and orders", async () => {
    const [a, b] = await Promise.all([app.evalToken(veg), app.evalToken(veg)]);
    const order = await placeOrder(a);
    await app.api("POST", "/api/cart/items", a, { dish_id: "D0001" });
    expect((await app.api("GET", "/api/cart", b)).body.item_count).toBe(0);
    expect((await app.api("GET", `/api/orders/${order.order_id}`, b)).status).toBe(404);
    expect((await app.api("POST", `/api/orders/${order.order_id}/cancel`, b, {})).status).toBe(404);
  });
});

describe("search", () => {
  it("applies every filter", async () => {
    const token = await app.evalToken({ diet: "nonveg", city: "Mumbai" });
    const { body } = await app.api("GET", "/api/restaurants?cuisine=Biryani&veg_only=true&max_price=300&min_rating=3.5&max_eta_minutes=50&limit=20", token);
    expect(body.restaurants.length).toBeGreaterThan(0);
    for (const r of body.restaurants) {
      expect(r).toMatchObject({ cuisine: "Biryani", city: "Mumbai", is_open: true });
      expect(r.rating).toBeGreaterThanOrEqual(3.5);
      for (const d of r.matching_dishes) {
        expect(d.veg_type).toBe("veg");
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(50);
        expect(d.eta_minutes).toBe(d.prep_minutes + r.travel_minutes);
      }
    }
  });
  it("does not confuse a shop's name with its food", async () => {
    const token = await app.evalToken({ diet: "nonveg", city: "Delhi" });
    expect((await app.api("GET", "/api/restaurants?query=chicken%20biryani", token)).body.restaurants).toEqual([]);
  });
});

describe("cart", () => {
  it("holds one restaurant and caps quantities", async () => {
    const token = await app.evalToken({ diet: "nonveg", city: "Bengaluru" });
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
    const other = (await app.api("GET", "/api/restaurants/R019/menu", token)).body.dishes[0].id;
    expect((await app.api("POST", "/api/cart/items", token, { dish_id: other })).body.error.code).toBe("CART_RESTAURANT_CONFLICT");
    expect((await app.api("POST", "/api/cart/items", token, { dish_id: other, replace_cart: true })).body.restaurant.id).toBe("R019");
    expect((await app.api("POST", "/api/cart/items", token, { dish_id: other, quantity: 50 })).body.error.code).toBe("QUANTITY_LIMIT");
  });
});

describe("confirmations", () => {
  it("one confirmation makes one order, even in a race", async () => {
    const token = await app.evalToken(veg);
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
    const { confirmation_id } = (await app.api("POST", "/api/orders/preview", token, {})).body;
    const tries = await Promise.all(Array.from({ length: 5 }, () => app.api("POST", "/api/orders", token, { confirmation_id })));
    expect(tries.filter((t) => t.status === 201)).toHaveLength(1);
    expect((await app.api("GET", "/api/orders", token)).body.orders).toHaveLength(1);
  });
  it("expires", async () => {
    const token = await app.evalToken(veg);
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
    const { confirmation_id } = (await app.api("POST", "/api/orders/preview", token, {})).body;
    await app.services.db.query("UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id = $1", [confirmation_id]);
    expect((await app.api("POST", "/api/orders", token, { confirmation_id })).body.error.code).toBe("CONFIRMATION_EXPIRED");
  });
  it("checks the profile again at order time", async () => {
    const token = await app.evalToken({ diet: "nonveg", city: "Bengaluru" });
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0002" });
    const { confirmation_id } = (await app.api("POST", "/api/orders/preview", token, {})).body;
    await app.api("PUT", "/api/me/profile", token, veg);
    expect((await app.api("POST", "/api/orders", token, { confirmation_id })).body.error.code).toBe("DIET_CONFLICT");
  });
  it("an old preview does not cover a later order", async () => {
    const token = await app.evalToken(veg);
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
    const first = (await app.api("POST", "/api/orders/preview", token, {})).body.confirmation_id;
    await placeOrder(token); // Two in the cart now, previewed and ordered.
    await app.api("POST", "/api/cart/items", token, { dish_id: "D0001" });
    expect((await app.api("POST", "/api/orders", token, { confirmation_id: first })).status).toBe(409);
  });
});

describe("order lifecycle", () => {
  it("walks through every status in order and stops at DELIVERED", async () => {
    const token = await app.evalToken(veg);
    const { order_id } = await placeOrder(token);
    let at = Date.now();
    const seen = ["PLACED"];
    for (const seconds of config.simStageSeconds) {
      at += seconds * 1000 + 200;
      await app.services.orders.tick(at);
      const [row] = await app.services.db.query<{ status: string }>("SELECT status FROM orders WHERE id = $1", [order_id]);
      seen.push(row!.status);
    }
    expect(seen).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    const { body } = await app.api("GET", `/api/orders/${order_id}`, token);
    expect(body.timeline.map((t: any) => t.status)).toEqual(seen);
    expect((await app.api("POST", `/api/orders/${order_id}/cancel`, token, {})).body.error.code).toBe("NOT_CANCELLABLE");
  });
  it("leaves the database alone once every order must be finished", async () => {
    const token = await app.evalToken(veg);
    await placeOrder(token);
    const lifetime = config.simStageSeconds.reduce((a, b) => a + b, 0) * 1000;
    expect(app.services.orders.mayBeMoving(Date.now() + lifetime)).toBe(true);
    expect(app.services.orders.mayBeMoving(Date.now() + lifetime + 120_000)).toBe(false);
  });
  it("creates the README logins once, and they work", async () => {
    await app.services.auth.ensureDemoUsers();
    await app.services.auth.ensureDemoUsers();
    const login = await app.api("POST", "/api/auth/login", undefined, { email: "jain@twiggy.test", password: DEMO_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.profile).toMatchObject({ diet: "jain", city: "Mumbai", budget: 800 });
  });
  it("cancels early orders and never revives them", async () => {
    const token = await app.evalToken(veg);
    const { order_id } = await placeOrder(token);
    expect((await app.api("POST", `/api/orders/${order_id}/cancel`, token, {})).body.status).toBe("CANCELLED");
    await app.services.orders.tick(Date.now() + 3_600_000);
    expect((await app.api("GET", `/api/orders/${order_id}`, token)).body.status).toBe("CANCELLED");
  });
});

describe("group orders", () => {
  it("friends add safe dishes, never see private data, and cannot order", async () => {
    const host = await app.evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "Secret Street 1" });
    await app.api("POST", "/api/cart/items", host, { dish_id: "D0001" });
    const { code } = (await app.api("POST", "/api/groups", host, {})).body;
    const view = (await app.api("GET", `/api/groups/${code}`)).body;
    expect(JSON.stringify(view)).not.toMatch(/Secret Street|budget/);
    expect(view.dishes.every((d: any) => d.veg_type === "veg" && !d.allergens.includes("peanut"))).toBe(true);
    const gluten = view.dishes.find((d: any) => d.allergens.includes("gluten"));
    expect((await app.api("POST", `/api/groups/${code}/items`, undefined, { name: "Ravi", dish_id: gluten.id, allergens: ["wheat"] })).body.error.code).toBe("ALLERGEN_CONFLICT");
    expect((await app.api("POST", `/api/groups/${code}/items`, undefined, { name: "Ravi", dish_id: "D0002" })).body.error.code).toBe("DIET_CONFLICT");
    expect((await app.api("POST", `/api/groups/${code}/items`, undefined, { name: "Ravi", dish_id: gluten.id })).status).toBe(201);
    expect((await app.api("GET", "/api/cart", host)).body.items.at(-1).added_by).toBe("Ravi");
    expect((await app.api("GET", "/api/groups/WRONGONE")).status).toBe(404);
  });
});

it("suggestions follow India time", async () => {
  expect(indiaHour(new Date("2026-01-01T03:00:00Z"))).toBe(8);
  const { body } = await app.api("GET", "/api/suggestions", await app.evalToken(veg));
  expect(body.picks.length).toBeGreaterThan(0);
});
