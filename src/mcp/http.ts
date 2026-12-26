import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router, type Request, type Response } from "express";
import { bearerToken } from "../http/middleware.js";
import type { Services } from "../services/index.js";
import { createMcpServer } from "./server.js";

/** Common spellings that clients send instead of the documented argument names. */
const ALIASES: Record<string, string> = {
  restaurantId: "restaurant_id", dishId: "dish_id", item_id: "dish_id", itemId: "dish_id", qty: "quantity",
  confirmationId: "confirmation_id", orderId: "order_id", maxPrice: "max_price", maxTotal: "max_total",
};

function normalizeArguments(message: any) {
  const args = message?.method === "tools/call" ? message.params?.arguments : null;
  if (!args || typeof args !== "object") return;
  for (const [alias, name] of Object.entries(ALIASES)) {
    if (alias in args && !(name in args)) {
      args[name] = args[alias];
      delete args[alias];
    }
  }
}

/** The SDK rejects requests without both media types. Simple HTTP clients often send only one. */
function acceptBoth(req: Request) {
  const value = "application/json, text/event-stream";
  req.headers.accept = value;
  const raw = req.rawHeaders;
  const at = raw.findIndex((h, i) => i % 2 === 0 && h.toLowerCase() === "accept");
  if (at >= 0) raw[at + 1] = value;
  else raw.push("Accept", value);
}

/**
 * Stateless Streamable HTTP: each POST authenticates, builds a server bound to that user and answers. No session
 * affinity, so it survives restarts and scales sideways. State lives in Postgres.
 */
export function mcpRouter(services: Services): Router {
  const router = Router();

  router.post("/", async (req: Request, res: Response) => {
    const token = bearerToken(req);
    const userId = token ? await services.auth.authenticate(token, ["mcp"]) : null;
    if (!userId) {
      res.status(401).set("WWW-Authenticate", 'Bearer realm="twiggy", error="invalid_token"').json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Missing, invalid or expired bearer token. The README explains how to get one." },
      });
      return;
    }
    acceptBoth(req);
    for (const message of Array.isArray(req.body) ? req.body : [req.body]) normalizeArguments(message);

    const server = createMcpServer(services, userId);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport as never);
    await transport.handleRequest(req, res, req.body);
  });

  router.all("/", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST. This server is stateless." } });
  });
  return router;
}
