import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { LlmConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { createServices } from "../src/services/index.js";

/** A real HTTP server on a random port. In-memory Postgres, or the server in TEST_DATABASE_URL. */
export async function startTwiggy(options: { llm?: LlmConfig[] } = {}) {
  const services = await createServices({ databaseUrl: process.env.TEST_DATABASE_URL });
  const server: Server = createApp(services, { llm: options.llm ?? [] }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function api(method: string, path: string, token?: string, body?: unknown) {
    const res = await fetch(url + path, {
      method,
      headers: { ...(body !== undefined && { "content-type": "application/json" }), ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json().catch(() => null)) as any };
  }
  const evalToken = async (profile: Record<string, unknown>) => (await api("POST", "/api/eval/token", undefined, profile)).body.token as string;

  /** The official MCP client over Streamable HTTP, exactly what an outside assistant uses. */
  async function mcp(token: string) {
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }) as never);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const raw = await client.callTool({ name, arguments: args });
      const text = (raw.content as Array<{ text: string }>)[0]?.text ?? "";
      if (!raw.isError) return { ok: true as const, data: raw.structuredContent as any, error: null };
      let error: any = { code: "PROTOCOL", message: text };
      try { error = JSON.parse(text).error; } catch { /* plain text from the SDK */ }
      return { ok: false as const, data: null, error };
    };
    return { client, call };
  }

  /** Sends one chat message and collects the stream. */
  async function chat(token: string, message: string, conversationId?: string | null) {
    const res = await fetch(`${url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ message, conversation_id: conversationId }),
    });
    const events = (await res.text()).split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
    const text = events.reduce((said, e) => (e.type === "text" ? said + e.delta : e.type === "retract" ? "" : said), "");
    return { events, text, done: events.find((e) => e.type === "done"), error: events.find((e) => e.type === "error") };
  }

  const stop = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await services.db.close();
  };
  return { url, services, api, evalToken, mcp, chat, stop };
}
export type Twiggy = Awaited<ReturnType<typeof startTwiggy>>;
