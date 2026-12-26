import type { Profile } from "../domain/types.js";
import type { CatalogService } from "./catalog.js";
import type { OrderService } from "./orders.js";

const SLOTS = [
  { until: 5, title: "Late-night cravings", cuisines: ["Street Food", "Biryani", "Desserts"] },
  { until: 11, title: "Good morning. Breakfast?", cuisines: ["South Indian", "Healthy", "North Indian"] },
  { until: 16, title: "Lunch time", cuisines: ["North Indian", "Biryani", "South Indian"] },
  { until: 19, title: "Evening snacks", cuisines: ["Street Food", "Desserts", "Chinese"] },
  { until: 23, title: "Dinner is calling", cuisines: ["Biryani", "Chinese", "North Indian"] },
  { until: 24, title: "Late-night cravings", cuisines: ["Street Food", "Biryani", "Desserts"] },
];

/** Hour in India, whatever the server's timezone is. */
export const indiaHour = (now = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now));

export async function suggest(userId: string, profile: Profile, catalog: CatalogService, orders: OrderService, now = new Date()) {
  const slot = SLOTS.find((s) => indiaHour(now) < s.until)!;
  const picks = slot.cuisines.flatMap((cuisine) => {
    const hit = catalog.search(profile, { cuisine, limit: 1 }).restaurants[0];
    const dish = hit?.matching_dishes[0];
    return hit && dish
      ? [{ dish_id: dish.id, dish: dish.name, price: dish.price, restaurant: hit.name, eta_minutes: dish.eta_minutes, prompt: `Order ${dish.name} from ${hit.name}` }]
      : [];
  });
  const { usual } = await orders.history(userId, { limit: 0 });
  return { title: slot.title, picks, usual };
}
