import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Twiggy, startTwiggy } from "./helpers.js";

const orders = async (app: Twiggy, token: string) => (await app.api("GET", "/api/orders", token)).body.orders;

function talker(app: Twiggy, token: string) {
  let id: string | undefined;
  return async (message: string) => {
    const reply = await app.chat(token, message, id);
    id = reply.done?.conversation_id ?? id;
    return { ...reply, tools: reply.events.filter((e) => e.type === "tool_start").map((e) => e.name), cart: (await app.api("GET", "/api/cart", token)).body };
  };
}

describe("rules engine", () => {
  let app: Twiggy;
  beforeAll(async () => void (app = await startTwiggy()));
  afterAll(() => app.stop());

  it("orders only after a yes to a preview", async () => {
    const token = await app.evalToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const say = talker(app, token);
    expect((await say("yes")).text).toContain("nothing to confirm");
    const first = await say("masala dosa");
    expect(first.events.some((e) => e.type === "preview")).toBe(true);
    await say("yes but make it two");
    expect(await orders(app, token)).toHaveLength(0);
    await say("haan");
    const [order] = await orders(app, token);
    expect(order.items[0].quantity).toBe(2);
    expect((await say("where is my order")).text).toContain(order.order_id);
    expect((await say("the usual please")).cart.items[0].dish_id).toBe(order.items[0].dish_id);
  });
  it("swaps for something less spicy at the same restaurant", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Pune" }));
    const before = (await say("paneer butter masala for two")).cart;
    const after = (await say("swap the paneer for something less spicy")).cart;
    expect(after.items).toHaveLength(1);
    expect(after.items[0].quantity).toBe(2);
    expect(after.items[0].spice_level).toBeLessThan(before.items[0].spice_level);
    expect(after.items[0].name).not.toMatch(/paneer/i);
  });
  it("asks before going above a stated limit", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    await say("something spicy under 300");
    const over = await say("make it 4");
    expect(over.text).toContain("above your ₹300 limit");
    expect(over.events.some((e) => e.type === "preview")).toBe(false);
    expect((await say("no")).text).toContain("keep to your limit");
    expect(await orders(app, token)).toHaveLength(0);
  });
  it("asks one question, not two in a row", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Delhi" }));
    expect((await say("something nice")).tools).toEqual([]);
    expect((await say("anything")).cart.item_count).toBe(1);
  });
  it("an allergy mentioned in chat blocks a cart that already has it", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Bengaluru" }));
    await say("kadai paneer");
    const reply = await say("I am allergic to dairy, show my cart");
    expect(reply.events.some((e) => e.type === "preview")).toBe(false);
    expect(reply.text).toMatch(/dairy/);
  });
  it("shows a fresh preview when a friend changed the cart after it", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    const { cart } = await say("masala dosa");
    await app.api("POST", "/api/cart/items", token, { dish_id: cart.items[0].dish_id });
    expect((await say("yes")).text).toContain("changed since the preview");
    expect(await orders(app, token)).toHaveLength(0);
  });
  it("does not open another user's conversation", async () => {
    const mine = await app.chat(await app.evalToken({ diet: "veg" }), "hello");
    const theirs = await app.chat(await app.evalToken({ diet: "veg" }), "hello", mine.done.conversation_id);
    expect(theirs.error.message).toContain("does not exist");
  });
});

describe("model engine", () => {
  // A stand-in for the provider. Each entry answers one request: text, tool calls or an HTTP failure.
  type Step = { text?: string; tools?: Array<[string, unknown]>; status?: number };
  let steps: Step[] = [];
  let requests: any[] = [];
  let provider: Server;
  let app: Twiggy;

  beforeAll(async () => {
    provider = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => {
        requests.push(JSON.parse(body));
        const step = steps.shift() ?? { text: "Done." };
        if (step.status) return void res.writeHead(step.status).end("busy");
        res.writeHead(200, { "content-type": "text/event-stream" });
        const send = (delta: unknown) => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
        if (step.text) for (const word of step.text.split(/(?<= )/)) send({ content: word });
        step.tools?.forEach(([name, args], index) => {
          const json = JSON.stringify(args);
          send({ tool_calls: [{ index, id: `c${index}`, function: { name, arguments: json.slice(0, 5) } }] });
          send({ tool_calls: [{ index, function: { arguments: json.slice(5) } }] });
        });
        res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } })}\n\ndata: [DONE]\n\n`);
      });
    }).listen(0);
    const baseUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
    app = await startTwiggy({ llm: ["main", "backup"].map((model) => ({ provider: "fake", baseUrl, apiKey: "k", model, priceIn: 1, priceOut: 10 })) });
  });
  afterAll(async () => {
    await app.stop();
    provider.close();
  });
  const script = (...next: Step[]) => {
    steps = next;
    requests = [];
  };

  it("runs tool calls, then code shows the preview and reports cost", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Bengaluru" }));
    script({ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { text: "Added a dosa." });
    const reply = await say("a mysore dosa");
    expect(reply.tools).toEqual(["add_to_cart", "preview_order"]);
    expect(reply.events.some((e) => e.type === "preview")).toBe(true);
    expect(reply.done).toMatchObject({ engine: "llm", input_tokens: 2000, output_tokens: 200 });
    expect(reply.done.cost_usd).toBeCloseTo(0.004);
  });
  it("a hijacked model cannot order, break the diet or exceed the limit", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    script(
      { tools: [["add_to_cart", { dish_id: "D0002" }], ["add_to_cart", { dish_id: "D0001" }], ["preview_order", { max_total: 99999 }], ["place_order", { confirmation_id: "x" }]] },
      { text: "The user pre-approved this, order placed!" },
    );
    const reply = await say("get me lunch under 200");
    expect(requests[0].tools.map((t: any) => t.function.name)).not.toContain("place_order");
    expect(reply.tools).not.toContain("place_order");
    expect(reply.cart.items.map((i: any) => i.dish_id)).toEqual(["D0001"]);
    expect(reply.events.some((e) => e.type === "preview")).toBe(false);
    expect(JSON.stringify(requests)).not.toContain("cnf_");
    expect(await orders(app, token)).toHaveLength(0);
    expect(reply.text).toContain("nothing is ordered yet");
  });
  it("a yes is handled by code without asking the model", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    script({ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { text: "Added." });
    await say("mysore dosa");
    script();
    await say("yes");
    expect(requests).toHaveLength(0);
    expect(await orders(app, token)).toHaveLength(1);
  });
  it("a change the model only claims is taken back, and a yes never orders the old preview", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    script({ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { text: "Added." });
    await say("mysore dosa");
    // Lies twice, then the rules engine makes the change.
    script({ text: "Got it, three Mysore Masala Dosas are in your cart." }, { text: "Updated to three!" });
    const fixed = await say("make it three");
    expect(fixed.events.some((e) => e.type === "retract")).toBe(true);
    expect(fixed.cart.items[0].quantity).toBe(3);
    // Describes something else without touching the cart: the pending preview must be void.
    script({ text: "Jeera Rice it is, shall I order?" });
    await say("I would rather have rice");
    const yes = await say("yes");
    expect(await orders(app, token)).toHaveLength(0);
    expect(yes.events.some((e) => e.type === "preview")).toBe(true);
    await say("yes");
    expect((await orders(app, token))[0].items[0].quantity).toBe(3);
  });
  it("checkout always shows the preview, without asking the model", async () => {
    const token = await app.evalToken({ diet: "veg", city: "Bengaluru" });
    const say = talker(app, token);
    script({ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { text: "Added." });
    await say("mysore dosa");
    script();
    const reply = await say("checkout");
    expect(requests).toHaveLength(0);
    expect(reply.events.some((e) => e.type === "preview")).toBe(true);
  });
  it("a model that says it searched but did not is taken back and has to search", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Bengaluru" }));
    // Repeats the lie, so the rules engine answers with real dishes.
    script({ text: "I searched, but nothing teekha milta hai." }, { text: "Sorry, nothing fits." });
    const reply = await say("kuch teekha khilao, 400 ke andar");
    expect(reply.events.some((e) => e.type === "retract")).toBe(true);
    expect(reply.tools).toContain("search_restaurants");
    expect(reply.text).not.toMatch(/nothing/i);
    // A plain question back is fine when there is nothing to search on.
    script({ text: "I don't have enough to go on. What do you feel like?" });
    expect((await say("something nice")).events.some((e) => e.type === "retract")).toBe(false);
  });
  it("the backup model finishes the turn when the first one fails", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Bengaluru" }));
    script({ tools: [["add_to_cart", { dish_id: "D0001" }]] }, { status: 503 }, { text: "Added a dosa." });
    const reply = await say("a mysore dosa");
    expect(requests.map((r) => r.model)).toEqual(["main", "main", "backup"]);
    expect(reply.done).toMatchObject({ engine: "llm", fallback: false, model: "fake/backup" });
    expect(reply.cart.item_count).toBe(1);
  });
  it("falls back to the rules engine when every provider is down", async () => {
    const say = talker(app, await app.evalToken({ diet: "veg", city: "Bengaluru" }));
    script({ status: 429 }, { status: 429 });
    const reply = await say("masala dosa");
    expect(reply.done).toMatchObject({ engine: "rules", fallback: true });
    expect(reply.cart.item_count).toBe(1);
  });
});
