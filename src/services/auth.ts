import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { config } from "../config.js";
import type { Db, Queryable } from "../db/driver.js";
import { normalizeAllergens } from "../domain/allergens.js";
import { AppError } from "../domain/errors.js";
import { AREAS, resolveCity } from "../domain/geo.js";
import type { Diet, Profile } from "../domain/types.js";

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await scryptAsync(password, salt, 64)).toString("base64")}`;
}

async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(".").map((part) => Buffer.from(part, "base64"));
  return timingSafeEqual(hash!, await scryptAsync(password, salt!, 64));
}

export interface ProfileInput {
  diet: Diet;
  allergens?: string[];
  city?: string;
  area?: string;
  address?: string;
  budget?: number | null;
}

export interface User { id: string; name: string; email: string | null; kind: "member" | "guest" | "eval" }

export function buildProfile(input: ProfileInput): Profile {
  const city = resolveCity(input.city ?? "Bengaluru");
  if (!city) throw new AppError("INVALID_INPUT", `Twiggy does not deliver in "${input.city}". Cities: ${Object.keys(AREAS).join(", ")}.`);
  const area = AREAS[city].find((a) => a.name === input.area) ?? AREAS[city][0]!;
  return {
    diet: input.diet,
    allergens: normalizeAllergens(input.allergens ?? []),
    city,
    address: input.address?.trim() || `${area.name}, ${city}`,
    lat: area.lat,
    lng: area.lng,
    budget: input.budget ?? null,
  };
}

/** Logins for judges, listed in the README. Not a secret: nothing here is real, and anyone can sign up. */
export const DEMO_PASSWORD = "twiggy-demo-2026";
const DEMO_USERS: Array<{ email: string; name: string; profile: ProfileInput }> = [
  { email: "veg@twiggy.test", name: "Veg Demo", profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 } },
  { email: "jain@twiggy.test", name: "Jain Demo", profile: { diet: "jain", allergens: [], city: "Mumbai", budget: 800 } },
  { email: "nonveg@twiggy.test", name: "Nonveg Demo", profile: { diet: "nonveg", allergens: ["shellfish"], city: "Delhi", budget: 1500 } },
];

export type AuthService = ReturnType<typeof createAuth>;

export function createAuth(db: Db) {
  const dummyHash = hashPassword(randomUUID());

  async function insertUser(q: Queryable, user: { name: string; kind: User["kind"]; email?: string; passwordHash?: string }, profile: Profile) {
    const id = randomUUID();
    await q.query("INSERT INTO users (id, email, password_hash, name, kind) VALUES ($1,$2,$3,$4,$5)", [
      id, user.email ?? null, user.passwordHash ?? null, user.name, user.kind,
    ]);
    await q.query(
      "INSERT INTO profiles (user_id, diet, allergens, city, address, lat, lng, budget) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [id, profile.diet, profile.allergens, profile.city, profile.address, profile.lat, profile.lng, profile.budget],
    );
    await q.query("INSERT INTO carts (user_id) VALUES ($1)", [id]);
    return id;
  }

  async function issueToken(userId: string, kind: "session" | "mcp", label = "") {
    const token = `${kind === "mcp" ? "twg_mcp" : "twg_ses"}_${randomBytes(32).toString("base64url")}`;
    const days = kind === "mcp" ? config.mcpTokenTtlDays : config.sessionTtlDays;
    const expiresAt = new Date(Date.now() + days * 86_400_000);
    await db.query("INSERT INTO tokens (token_hash, user_id, kind, label, expires_at) VALUES ($1,$2,$3,$4,$5)", [
      hashToken(token), userId, kind, label, expiresAt,
    ]);
    return { token, expires_at: expiresAt.toISOString() };
  }

  return {
    issueToken,

    async signUp(input: { email: string; password: string; name: string; profile: ProfileInput }) {
      const profile = buildProfile(input.profile);
      const passwordHash = await hashPassword(input.password);
      const email = input.email.trim().toLowerCase();
      const [existing] = await db.query("SELECT 1 FROM users WHERE email = $1", [email]);
      if (existing) throw new AppError("CONFLICT", "An account with this email already exists. Log in instead.");
      return db.tx((q) => insertUser(q, { name: input.name.trim(), kind: "member", email, passwordHash }, profile));
    },

    /** Creates the demo logins that do not exist yet. */
    async ensureDemoUsers() {
      for (const demo of DEMO_USERS) {
        const [existing] = await db.query("SELECT 1 FROM users WHERE email = $1", [demo.email]);
        if (existing) continue;
        const passwordHash = await hashPassword(DEMO_PASSWORD);
        await db.tx((q) => insertUser(q, { name: demo.name, kind: "member", email: demo.email, passwordHash }, buildProfile(demo.profile)));
      }
    },

    async logIn(email: string, password: string) {
      const [user] = await db.query<{ id: string; password_hash: string }>(
        "SELECT id, password_hash FROM users WHERE email = $1 AND password_hash IS NOT NULL",
        [email.trim().toLowerCase()],
      );
      // Hash even when the account is missing so timing does not reveal which emails exist.
      const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash));
      if (!user || !ok) throw new AppError("UNAUTHORIZED", "Wrong email or password.");
      return user.id;
    },

    /** Isolated throwaway user: demo guests and the automated tests. */
    createThrowaway: (kind: "guest" | "eval", input: ProfileInput) => {
      const profile = buildProfile(input);
      return db.tx((q) => insertUser(q, { name: kind === "guest" ? "Guest" : "Eval user", kind }, profile));
    },

    async authenticate(token: string, kinds: Array<"session" | "mcp">): Promise<string | null> {
      const [row] = await db.query<{ user_id: string }>(
        "SELECT user_id FROM tokens WHERE token_hash = $1 AND kind = ANY($2) AND expires_at > now()",
        [hashToken(token), kinds],
      );
      return row?.user_id ?? null;
    },

    revoke: (token: string) => db.query("DELETE FROM tokens WHERE token_hash = $1", [hashToken(token)]),
    revokeMcpTokens: (userId: string) => db.query("DELETE FROM tokens WHERE user_id = $1 AND kind = 'mcp'", [userId]),

    async user(userId: string): Promise<User> {
      const [row] = await db.query<User>("SELECT id, name, email, kind FROM users WHERE id = $1", [userId]);
      if (!row) throw new AppError("UNAUTHORIZED", "Unknown user.");
      return row;
    },

    async profile(userId: string, q: Queryable = db): Promise<Profile> {
      const [row] = await q.query<Profile>(
        "SELECT diet, allergens, city, address, lat, lng, budget FROM profiles WHERE user_id = $1",
        [userId],
      );
      if (!row) throw new AppError("UNAUTHORIZED", "Unknown user.");
      return row;
    },

    async updateProfile(userId: string, input: ProfileInput): Promise<Profile> {
      const p = buildProfile(input);
      await db.query(
        "UPDATE profiles SET diet=$2, allergens=$3, city=$4, address=$5, lat=$6, lng=$7, budget=$8 WHERE user_id=$1",
        [userId, p.diet, p.allergens, p.city, p.address, p.lat, p.lng, p.budget],
      );
      return p;
    },
  };
}
