import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express, { type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import { createGenie } from "../agent/genie.js";
import { config, type LlmConfig } from "../config.js";
import { AppError } from "../domain/errors.js";
import { AREAS } from "../domain/geo.js";
import { KNOWN_ALLERGENS } from "../domain/allergens.js";
import { CUISINES, DIETS } from "../domain/types.js";
import { mcpRouter } from "../mcp/http.js";
import { searchInput } from "../mcp/schemas.js";
import { MAX_QUANTITY } from "../services/cart.js";
import type { Services } from "../services/index.js";
import { suggest } from "../services/suggestions.js";
import { SESSION_COOKIE, errorHandler, parse, requireJson, requireUser, sessionToken } from "./middleware.js";

const profileInput = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  city: z.string().max(40).optional(),
  area: z.string().max(60).optional(),
  address: z.string().max(200).optional(),
  budget: z.number().int().positive().max(100_000).nullish(),
});
const signUpInput = z.object({
  name: z.string().trim().min(1).max(60),
  email: z.email().max(200),
  password: z.string().min(8, "Use at least 8 characters").max(200),
  profile: profileInput,
});
const logInInput = z.object({ email: z.string().max(200), password: z.string().max(200) });
const quantity = z.number().int().min(1).max(MAX_QUANTITY);

/** Query strings are text. Turns "true", "300" and "peanut,soy" into the types the search schema expects. */
function searchFilters(query: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(query)) {
    if (typeof value !== "string" || value === "") continue;
    if (key === "exclude_allergens") out[key] = value.split(",");
    else if (["veg_only", "jain_only", "open_only"].includes(key)) out[key] = value === "true" || value === "1";
    else if (/^(max|min)_|^limit$/.test(key)) out[key] = Number(value);
    else out[key] = value;
  }
  return parse(z.object(searchInput), out);
}

/** Signed-in routes count per user, so people behind one office IP do not share a limit. */
const limiter = (perMinute: number) =>
  rateLimit({
    keyGenerator: (req, res) => res.locals.userId ?? ipKeyGenerator(req.ip ?? ""),
    windowMs: 60_000, limit: perMinute, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests. Try again in a minute." } },
  });

function openStream(res: Response) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  return (event: object) => void res.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function createApp(services: Services, options: { llm?: LlmConfig | null } = {}) {
  const { auth, catalog, cart, checkout, orders, groups, events } = services;
  const genie = createGenie(services, options.llm === undefined ? config.llm : options.llm);
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: { "img-src": ["'self'", "data:"], "script-src": ["'self'"], "style-src": ["'self'", "'unsafe-inline'"], "upgrade-insecure-requests": config.production ? [] : null },
    },
  }));
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/health", async (_req, res) => {
    await services.db.query("SELECT 1");
    res.json({ ok: true, genie: genie.engine });
  });
  app.get("/api/meta", (_req, res) => {
    res.json({
      areas: Object.fromEntries(Object.entries(AREAS).map(([city, areas]) => [city, areas.map((a) => a.name)])),
      allergens: KNOWN_ALLERGENS, diets: DIETS, cuisines: CUISINES, mcp_url: `${config.publicUrl}/mcp`, genie: genie.engine,
    });
  });

  app.use("/mcp", limiter(1200), mcpRouter(services));
  app.use("/api", requireJson);

  // Contract endpoint for the automated tests. Open by design: it can only create new, isolated users.
  app.post("/api/eval/token", limiter(300), async (req, res) => {
    const userId = await auth.createThrowaway("eval", parse(profileInput, req.body));
    const { token, expires_at } = await auth.issueToken(userId, "mcp", "eval");
    res.json({ token, expires_at, mcp_url: `${config.publicUrl}/mcp` });
  });

  async function startSession(res: Response, userId: string, status = 200) {
    const { token } = await auth.issueToken(userId, "session");
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: config.production, maxAge: config.sessionTtlDays * 86_400_000, path: "/" });
    res.status(status).json({ user: await auth.user(userId), profile: await auth.profile(userId) });
  }
  const credentialLimit = limiter(20);
  app.post("/api/auth/signup", credentialLimit, async (req, res) => startSession(res, await auth.signUp(parse(signUpInput, req.body)), 201));
  app.post("/api/auth/login", credentialLimit, async (req, res) => {
    const { email, password } = parse(logInInput, req.body);
    await startSession(res, await auth.logIn(email, password));
  });
  app.post("/api/auth/guest", credentialLimit, async (req, res) => startSession(res, await auth.createThrowaway("guest", parse(profileInput, req.body)), 201));
  app.post("/api/auth/logout", async (req, res) => {
    const token = sessionToken(req);
    if (token) await auth.revoke(token);
    res.clearCookie(SESSION_COOKIE, { path: "/" }).json({ ok: true });
  });

  // Friends in a group order have no account. The unguessable code is their only right, and only on that cart.
  const groupLimit = limiter(120);
  app.get("/api/groups/:code", groupLimit, async (req, res) => void res.json(await groups.view(String(req.params.code))));
  app.post("/api/groups/:code/items", groupLimit, async (req, res) => {
    const body = parse(z.object({ name: z.string().max(60), dish_id: z.string().max(20), quantity: quantity.max(10).optional(), allergens: z.array(z.string().max(40)).max(20).optional() }), req.body);
    await groups.add(String(req.params.code), body);
    res.status(201).json(await groups.view(String(req.params.code)));
  });

  const api = express.Router();
  api.use(requireUser(auth));
  const me = (res: Response) => res.locals.userId as string;

  api.get("/me", async (_req, res) => void res.json({ user: await auth.user(me(res)), profile: await auth.profile(me(res)) }));
  api.put("/me/profile", async (req, res) => void res.json({ profile: await auth.updateProfile(me(res), parse(profileInput, req.body)) }));
  api.post("/me/mcp-token", async (_req, res) => void res.status(201).json({ ...(await auth.issueToken(me(res), "mcp", "app")), mcp_url: `${config.publicUrl}/mcp` }));
  api.delete("/me/mcp-token", async (_req, res) => {
    await auth.revokeMcpTokens(me(res));
    res.json({ ok: true });
  });

  api.get("/restaurants", async (req, res) => void res.json(catalog.search(await auth.profile(me(res)), searchFilters(req.query))));
  api.get("/restaurants/:id/menu", async (req, res) => void res.json(catalog.menu(await auth.profile(me(res)), req.params.id)));

  api.get("/cart", async (_req, res) => void res.json(await cart.read(me(res))));
  api.post("/cart/items", async (req, res) => {
    const body = parse(z.object({ dish_id: z.string().max(20), quantity: quantity.optional(), replace_cart: z.boolean().optional() }), req.body);
    res.status(201).json(await cart.add(me(res), body));
  });
  api.put("/cart/items/:dishId", async (req, res) => {
    const body = parse(z.object({ quantity: z.number().int().min(0).max(MAX_QUANTITY) }), req.body);
    res.json(await cart.setQuantity(me(res), req.params.dishId, body.quantity));
  });
  api.delete("/cart", async (_req, res) => void res.json(await cart.clear(me(res))));

  api.post("/orders/preview", async (req, res) => {
    const body = parse(z.object({ max_total: z.number().positive().optional() }), req.body);
    res.json(await checkout.preview(me(res), body));
  });
  api.post("/orders", async (req, res) => {
    const { confirmation_id } = parse(z.object({ confirmation_id: z.string().min(1).max(80) }), req.body);
    res.status(201).json(await checkout.place(me(res), confirmation_id));
  });
  api.get("/orders", async (_req, res) => void res.json(await orders.history(me(res), { limit: 20 })));
  api.get("/orders/:id", async (req, res) => void res.json(await orders.track(me(res), req.params.id)));
  api.post("/orders/:id/cancel", async (req, res) => void res.json(await orders.cancel(me(res), req.params.id)));

  api.get("/suggestions", async (_req, res) => void res.json(await suggest(me(res), await auth.profile(me(res)), catalog, orders)));
  api.post("/groups", async (_req, res) => void res.status(201).json(await groups.open(me(res))));
  api.delete("/groups", async (_req, res) => {
    await groups.close(me(res));
    res.json({ ok: true });
  });

  api.get("/chat", async (_req, res) => void res.json(await genie.latest(me(res))));
  api.post("/chat", limiter(60), async (req, res) => {
    const body = parse(z.object({ message: z.string().trim().min(1).max(1000), conversation_id: z.string().max(60).nullish() }), req.body);
    const send = openStream(res);
    try {
      const summary = await genie.chat(me(res), { message: body.message, conversationId: body.conversation_id ?? undefined }, send);
      send({ type: "done", ...summary });
    } catch (err) {
      if (!(err instanceof AppError)) console.error("chat failed:", err);
      send({ type: "error", message: err instanceof AppError ? err.message : "Genie hit a problem. Nothing was ordered. Please try again." });
    }
    res.end();
  });

  /** Live cart and order updates for open tabs. */
  api.get("/events", (_req, res) => {
    const send = openStream(res);
    send({ type: "ready" });
    const unsubscribe = events.subscribe(me(res), send);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
    res.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.use("/api", api);
  app.use("/api", () => {
    throw new AppError("NOT_FOUND", "No such endpoint.");
  });

  const web = resolve("web/dist");
  if (existsSync(web)) {
    app.use(express.static(web, { index: false, maxAge: "1h" }));
    app.get(/.*/, (_req, res) => void res.set("Cache-Control", "no-cache").sendFile("index.html", { root: web }));
  }
  app.use(errorHandler);
  return app;
}
