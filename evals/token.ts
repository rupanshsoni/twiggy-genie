import { parseArgs } from "node:util";

/** Prints a fresh MCP bearer token: npm run token -- --url http://localhost:8080 --diet jain --allergens peanut,soy */
const { values } = parseArgs({
  options: {
    url: { type: "string", default: process.env.PUBLIC_URL ?? "http://localhost:8080" }, diet: { type: "string", default: "veg" },
    allergens: { type: "string", default: "" }, city: { type: "string", default: "Bengaluru" }, budget: { type: "string" },
  },
});
const res = await fetch(`${values.url}/api/eval/token`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ diet: values.diet, allergens: values.allergens!.split(",").filter(Boolean), city: values.city, budget: values.budget ? Number(values.budget) : undefined }),
});
const body = (await res.json()) as { token?: string; error?: { message: string } };
if (!body.token) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
console.log(body.token);
