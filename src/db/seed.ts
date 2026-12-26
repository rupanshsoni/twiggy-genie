import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dish, Restaurant } from "../domain/types.js";
import type { Db } from "./driver.js";
import { SCHEMA } from "./schema.js";

const read = <T>(dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), "utf8")) as T[];

/** Creates the schema and loads the dataset once. Safe to run on every boot. */
export async function migrateAndSeed(db: Db, dataDir: string): Promise<void> {
  // A multi-statement string is one transaction, so the lock makes parallel boots take turns.
  await db.exec(`SELECT pg_advisory_xact_lock(7741001); ${SCHEMA}`);
  const [row] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM dishes");
  if (row && row.n > 0) return;

  // One JSON parameter per table keeps the import to two round trips on a remote database.
  await db.tx(async (q) => {
    await q.query(
      `INSERT INTO restaurants
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text, cuisine text, description text,
         lat float8, lng float8, rating float8, open_hours text, is_open boolean, price_band int)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(read<Restaurant>(dataDir, "restaurants.json"))],
    );
    await q.query(
      `INSERT INTO dishes
       SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
              ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
       FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text, veg_type text,
         jain_friendly boolean, spice_level int, allergens jsonb, price int, prep_minutes int, rating float8)
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(read<Dish>(dataDir, "dishes.json"))],
    );
  });
}
