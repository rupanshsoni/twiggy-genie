import { afterAll, beforeAll, expect, it } from "vitest";
import { type Twiggy, startTwiggy } from "./helpers.js";

let app: Twiggy;
beforeAll(async () => void (app = await startTwiggy()));
afterAll(() => app.stop());

const REQUIRED = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
const rpc = (method: string, params: unknown = {}) => ({ jsonrpc: "2.0", id: 1, method, params });

it("needs a valid bearer token", async () => {
  for (const token of [undefined, "nope"]) {
    const res = await app.api("POST", "/mcp", token, rpc("tools/list"));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
  }
});

it("lists all contract tools with input and output schemas", async () => {
  const { client } = await app.mcp(await app.evalToken({ diet: "veg" }));
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(REQUIRED));
  for (const t of tools) {
    expect(t.inputSchema.type, t.name).toBe("object");
    expect(t.outputSchema?.type, t.name).toBe("object");
    expect(t.description, t.name).toBeTruthy();
  }
  expect(tools.find((t) => t.name === "place_order")!.inputSchema.required).toEqual(["confirmation_id"]);
});

it("works for a bare HTTP client: no handshake, no Accept header, camelCase arguments", async () => {
  const token = await app.evalToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const res = await app.api("POST", "/mcp", token, rpc("tools/call", { name: "add_to_cart", arguments: { dishId: "D0001", qty: 1 } }));
  expect(res.status).toBe(200);
  expect(res.body.result.structuredContent).toMatchObject({ total: 343, item_count: 1 });
});

it("rejects arguments of the wrong type", async () => {
  const { call } = await app.mcp(await app.evalToken({ diet: "veg" }));
  expect((await call("add_to_cart", { dish_id: "D0001", quantity: -2 })).ok).toBe(false);
  expect((await call("add_to_cart", { dish_id: "D0001", quantity: 1.5 })).ok).toBe(false);
  expect((await call("view_cart")).data.item_count).toBe(0);
});

it("answers GET with 405 because it is stateless", async () => expect((await app.api("GET", "/mcp")).status).toBe(405));

it("a session cookie token is not an MCP token", async () => {
  const res = await app.api("POST", "/api/auth/guest", undefined, { diet: "veg" });
  const session = decodeURIComponent(/twiggy_session=([^;]+)/.exec(res.headers.get("set-cookie")!)![1]!);
  expect((await app.api("POST", "/mcp", session, rpc("tools/list"))).status).toBe(401);
});
