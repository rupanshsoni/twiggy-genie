import { config } from "./config.js";
import { createApp } from "./http/app.js";
import { createServices } from "./services/index.js";
import { startSimulator } from "./services/orders.js";

const services = await createServices({ databaseUrl: config.databaseUrl, dir: config.pgliteDir });
// Two servers starting at once can collide here. The logins exist either way, so that must not stop the start.
await services.auth.ensureDemoUsers().catch((err) => console.error("demo logins:", (err as Error).message));
const stopSimulator = startSimulator(services.orders);
const server = createApp(services).listen(config.port, () => {
  console.log(`Twiggy is up on ${config.publicUrl}`);
  console.log(`  MCP      ${config.publicUrl}/mcp`);
  console.log(`  Genie    ${config.llm.map((m) => `${m.provider}/${m.model}`).join(", then ") || "rules engine (no model configured)"}`);
  console.log(`  Database ${config.databaseUrl ? "Postgres" : `embedded, ${config.pgliteDir}`}`);
});

function shutdown() {
  stopSimulator();
  server.close(() => void services.db.close().finally(() => process.exit(0)));
  server.closeAllConnections();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
