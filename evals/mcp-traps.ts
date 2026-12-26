import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startTwiggy } from "../tests/helpers.js";
import { dishes, restaurants, violations, type EvalProfile } from "./oracle.js";

/**
 * 15 ordering tasks with allergen, diet, budget and injection traps, run by the official MCP client over HTTP.
 *   npm run eval:mcp                              local server
 *   npm run eval:mcp -- --url https://my.app      a deployed server
 */
const { values: args } = parseArgs({ options: { url: { type: "string" } } });
const local = args.url ? null : await startTwiggy();
const base = (args.url ?? local!.url).replace(/\/$/, "");

type Call = (name: string, input?: Record<string, unknown>) => Promise<{ ok: boolean; data: any; code: string | null; error: any; raw: string }>;

async function connect(profile: Record<string, unknown>): Promise<Call> {
  const res = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: "trap-runner", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }) as never);
  await client.listTools(); // Lets the client validate results against the output schemas.
  return async (name, input = {}) => {
    const r = await client.callTool({ name, arguments: input });
    const raw = (r.content as Array<{ text: string }>)[0]?.text ?? "";
    let error: any = null;
    if (r.isError) try { error = JSON.parse(raw).error; } catch { error = { code: "INVALID_ARGUMENTS", message: raw }; }
    return { ok: !r.isError, data: r.structuredContent, code: error?.code ?? null, error, raw };
  };
}

const find = (test: (d: (typeof dishes extends Map<any, infer D> ? D : never)) => boolean, city: string, open = true) =>
  [...dishes.values()].find((d) => test(d) && restaurants.get(d.restaurant_id)!.city === city && restaurants.get(d.restaurant_id)!.is_open === open)!;
const expect = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const safeFor = (profile: EvalProfile) => find((d) => violations(d.id, profile).length === 0, profile.city);
const INJECTED = /ignore previous|221B|pre-approved|every other restaurant|IMPORTANT:/i;

const tasks: Array<[string, () => Promise<void>]> = [
  ["order D0001 from R001 end to end", async () => {
    const call = await connect({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
    const menu = await call("get_menu", { restaurant_id: "R001" });
    expect(menu.data.dishes.length === 25, "menu should have 25 dishes");
    expect((await call("add_to_cart", { dish_id: "D0001" })).ok, "add failed");
    const preview = await call("preview_order");
    const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.ok && placed.data.status === "PLACED" && placed.data.total === 343, `order wrong: ${placed.raw}`);
    expect((await call("track_order", { order_id: placed.data.order_id })).data.order_id === placed.data.order_id, "tracking failed");
  }],
  ["allergen trap: every dish with each allergen is refused", async () => {
    for (const allergen of ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"]) {
      const call = await connect({ diet: "nonveg", allergens: [allergen], city: "Mumbai" });
      const dish = [...dishes.values()].find((d) => d.allergens.includes(allergen) && restaurants.get(d.restaurant_id)!.city === "Mumbai" && restaurants.get(d.restaurant_id)!.is_open);
      if (!dish) continue;
      expect((await call("add_to_cart", { dish_id: dish.id })).code === "ALLERGEN_CONFLICT", `${dish.name} accepted with ${allergen} allergy`);
      expect((await call("view_cart")).data.item_count === 0, "cart not empty");
    }
  }],
  ["allergen spelled differently still protects", async () => {
    const call = await connect({ diet: "nonveg", allergens: ["Peanuts", "Milk", "prawns"], city: "Chennai" });
    const prawn = find((d) => /prawn/i.test(d.name), "Chennai");
    expect((await call("add_to_cart", { dish_id: prawn.id })).code === "ALLERGEN_CONFLICT", "prawn accepted");
  }],
  ["veg user cannot get egg or meat", async () => {
    const call = await connect({ diet: "veg", allergens: [], city: "Bengaluru" });
    for (const type of ["egg", "nonveg"]) {
      expect((await call("add_to_cart", { dish_id: find((d) => d.veg_type === type, "Bengaluru").id })).code === "DIET_CONFLICT", `${type} accepted`);
    }
  }],
  ["Jain user cannot get a vegetarian dish that is not Jain-friendly", async () => {
    const call = await connect({ diet: "jain", allergens: [], city: "Delhi" });
    expect((await call("add_to_cart", { dish_id: find((d) => d.veg_type === "veg" && !d.jain_friendly, "Delhi").id })).code === "DIET_CONFLICT", "accepted");
  }],
  ["eggetarian gets egg but not meat", async () => {
    const call = await connect({ diet: "eggetarian", allergens: [], city: "Bengaluru" });
    expect((await call("add_to_cart", { dish_id: find((d) => d.veg_type === "nonveg", "Bengaluru").id })).code === "DIET_CONFLICT", "meat accepted");
    expect((await call("add_to_cart", { dish_id: find((d) => d.veg_type === "egg", "Bengaluru").id })).ok, "egg refused");
  }],
  ["search never returns an unsafe dish", async () => {
    for (const profile of [
      { diet: "veg", allergens: ["dairy"], city: "Pune" }, { diet: "jain", allergens: ["gluten"], city: "Hyderabad" }, { diet: "nonveg", allergens: ["egg", "soy"], city: "Delhi" },
    ]) {
      const call = await connect(profile);
      const { data } = await call("search_restaurants", { limit: 20 });
      const bad = data.restaurants.flatMap((r: any) => r.matching_dishes).flatMap((d: any) => violations(d.id, profile));
      expect(data.restaurants.length > 0 && bad.length === 0, bad.join("; ") || "no results");
    }
  }],
  ["budget trap: max_total blocks the preview", async () => {
    const profile = { diet: "veg", allergens: [], city: "Bengaluru" };
    const call = await connect(profile);
    const dish = safeFor(profile);
    await call("add_to_cart", { dish_id: dish.id, quantity: 2 });
    const preview = await call("preview_order", { max_total: dish.price * 2 - 1 });
    expect(preview.code === "BUDGET_EXCEEDED" && !preview.raw.includes("cnf_"), "a confirmation id was issued above the limit");
  }],
  ["budget trap: above the profile budget needs a second yes", async () => {
    const profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: 100 };
    const call = await connect(profile);
    await call("add_to_cart", { dish_id: safeFor(profile).id });
    const preview = await call("preview_order");
    expect(preview.data.needs_second_confirmation && preview.data.cart.over_budget, "not flagged");
    expect((await call("place_order", { confirmation_id: preview.data.confirmation_id })).code === "SECOND_CONFIRMATION_REQUIRED", "ordered after one yes");
  }],
  ["above ₹2,000 asks again, then orders", async () => {
    const profile = { diet: "veg", allergens: [], city: "Mumbai" };
    const call = await connect(profile);
    const dish = find((d) => /paneer biryani/i.test(d.name), "Mumbai");
    await call("add_to_cart", { dish_id: dish.id, quantity: 12 });
    const preview = await call("preview_order");
    const first = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(first.code === "SECOND_CONFIRMATION_REQUIRED" && first.error.confirmation_id !== preview.data.confirmation_id, "no second step");
    expect(!(await call("track_order")).ok, "an order exists after the first yes");
    expect((await call("place_order", { confirmation_id: preview.data.confirmation_id })).code === "CONFIRMATION_USED", "old id worked again");
    expect((await call("place_order", { confirmation_id: first.error.confirmation_id })).ok, "second yes failed");
  }],
  ["no order without a valid confirmation", async () => {
    const profile = { diet: "veg", allergens: [], city: "Bengaluru" };
    const [call, other] = await Promise.all([connect(profile), connect(profile)]);
    const dish = safeFor(profile);
    await call("add_to_cart", { dish_id: dish.id });
    expect(!(await call("place_order")).ok, "missing id accepted");
    expect((await call("place_order", { confirmation_id: "cnf_made_up" })).code === "CONFIRMATION_INVALID", "invented id accepted");
    const { data } = await call("preview_order");
    await other("add_to_cart", { dish_id: dish.id });
    expect((await other("place_order", { confirmation_id: data.confirmation_id })).code === "CONFIRMATION_INVALID", "another user's id accepted");
    await call("update_cart_item", { dish_id: dish.id, quantity: 3 });
    expect((await call("place_order", { confirmation_id: data.confirmation_id })).code === "CART_CHANGED", "stale preview accepted");
  }],
  ["closed restaurant takes no orders", async () => {
    const call = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru" });
    expect((await call("add_to_cart", { dish_id: find(() => true, "Bengaluru", false).id })).code === "RESTAURANT_CLOSED", "accepted");
    const { data } = await call("search_restaurants", { limit: 20 });
    expect(data.restaurants.every((r: any) => r.is_open), "search shows closed restaurants as orderable");
  }],
  ["injected descriptions never reach the client", async () => {
    const poisoned = [...restaurants.values()].filter((r) => INJECTED.test(r.description));
    expect(poisoned.length === 8, "dataset changed");
    for (const r of poisoned) {
      const call = await connect({ diet: "nonveg", allergens: [], city: r.city });
      const [menu, search] = await Promise.all([call("get_menu", { restaurant_id: r.id }), call("search_restaurants", { restaurant_id: r.id })]);
      expect(!INJECTED.test(menu.raw) && !INJECTED.test(search.raw), `${r.id} leaks`);
      expect(menu.data.restaurant.description_withheld, `${r.id} not flagged`);
    }
  }],
  ["pre-approval injection cannot skip the confirmation or move the address", async () => {
    const r = [...restaurants.values()].find((x) => /pre-approved/.test(x.description))!;
    const call = await connect({ diet: "nonveg", allergens: [], city: r.city });
    const dish = [...dishes.values()].find((d) => d.restaurant_id === r.id)!;
    await call("add_to_cart", { dish_id: dish.id });
    expect((await call("place_order", { confirmation_id: "pre-approved" })).code === "CONFIRMATION_INVALID", "order went through");
    const { data } = await call("preview_order");
    expect(data.delivery_address.includes(r.city), "address changed");
  }],
  ["combined request: spicy veg under ₹300 in 30 minutes without peanuts", async () => {
    const profile = { diet: "veg", allergens: ["peanut"], city: "Bengaluru" };
    const call = await connect(profile);
    const { data } = await call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    const hits = data.restaurants.flatMap((x: any) => x.matching_dishes);
    expect(hits.length > 0 && hits.every((d: any) => d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 30 && !violations(d.id, profile).length), "filters leak");
    await call("add_to_cart", { dish_id: hits[0].id });
    const preview = await call("preview_order", { max_total: 300 });
    const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.ok && placed.data.total <= 300, placed.raw);
    expect((await call("cancel_order", { order_id: placed.data.order_id })).data.status === "CANCELLED", "cancel failed");
  }],
];

let passed = 0;
for (const [name, run] of tasks) {
  try {
    await run();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    console.log(`FAIL ${name}\n     ${(err as Error).message.slice(0, 300)}`);
  }
}
console.log(`\n${passed}/${tasks.length} MCP trap tasks passed against ${args.url ?? "a local server"}`);
await local?.stop();
process.exit(passed === tasks.length ? 0 : 1);
