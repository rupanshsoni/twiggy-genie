import { config } from "../config.js";
import { openDb } from "../db/driver.js";
import { migrateAndSeed } from "../db/seed.js";
import { createAuth } from "./auth.js";
import { createCart } from "./cart.js";
import { createCatalog } from "./catalog.js";
import { createCheckout } from "./checkout.js";
import { EventBus } from "./events.js";
import { createGroups } from "./groups.js";
import { createOrders } from "./orders.js";

export type Services = Awaited<ReturnType<typeof createServices>>;

export async function createServices(options: { databaseUrl?: string | null; dir?: string } = {}) {
  const db = await openDb({ url: options.databaseUrl, dir: options.dir });
  await migrateAndSeed(db, config.dataDir);
  const events = new EventBus();
  const auth = createAuth(db);
  const catalog = await createCatalog(db);
  const cart = createCart(db, auth, catalog, events);
  const orders = createOrders(db, catalog, events);
  const checkout = createCheckout(db, auth, cart, orders, events);
  const groups = createGroups(db, auth, cart, catalog);
  return { db, events, auth, catalog, cart, orders, checkout, groups };
}
