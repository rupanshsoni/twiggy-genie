/** Whole schema, idempotent. Money is integer rupees. Constraints repeat the rules that must never break. */
export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT UNIQUE,
  password_hash TEXT,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'member' CHECK (kind IN ('member','guest','eval')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id   TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  diet      TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens TEXT[] NOT NULL DEFAULT '{}',
  city      TEXT NOT NULL,
  address   TEXT NOT NULL,
  lat       DOUBLE PRECISION NOT NULL,
  lng       DOUBLE PRECISION NOT NULL,
  budget    INTEGER CHECK (budget IS NULL OR budget > 0)
);

-- Only SHA-256 hashes of bearer tokens are stored.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('session','mcp')),
  label      TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS restaurants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  cuisine     TEXT NOT NULL,
  description TEXT NOT NULL,
  lat         DOUBLE PRECISION NOT NULL,
  lng         DOUBLE PRECISION NOT NULL,
  rating      DOUBLE PRECISION NOT NULL,
  open_hours  TEXT NOT NULL,
  is_open     BOOLEAN NOT NULL,
  price_band  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id            TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name          TEXT NOT NULL,
  veg_type      TEXT NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly BOOLEAN NOT NULL,
  spice_level   INTEGER NOT NULL,
  allergens     TEXT[] NOT NULL,
  price         INTEGER NOT NULL CHECK (price > 0),
  prep_minutes  INTEGER NOT NULL,
  rating        DOUBLE PRECISION NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant ON dishes(restaurant_id);

-- One cart per user, one restaurant per cart.
CREATE TABLE IF NOT EXISTS carts (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  TEXT NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes(id),
  added_by TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  added_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, dish_id, added_by)
);

CREATE TABLE IF NOT EXISTS orders (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id      TEXT NOT NULL REFERENCES restaurants(id),
  status             TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  total              INTEGER NOT NULL,
  eta_minutes        INTEGER NOT NULL,
  address            TEXT NOT NULL,
  placed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  next_transition_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS orders_user ON orders(user_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS orders_due ON orders(next_transition_at) WHERE next_transition_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id  TEXT NOT NULL REFERENCES dishes(id),
  added_by TEXT NOT NULL DEFAULT '',
  name     TEXT NOT NULL,
  price    INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, dish_id, added_by)
);
CREATE TABLE IF NOT EXISTS order_events (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status   TEXT NOT NULL,
  at       TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (order_id, status)
);

-- A confirmation is proof that this user previewed exactly this cart. Single use, short lived.
CREATE TABLE IF NOT EXISTS confirmations (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fingerprint  TEXT NOT NULL,
  total        INTEGER NOT NULL,
  step         INTEGER NOT NULL CHECK (step IN (1,2)),
  needs_second BOOLEAN NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  order_id     TEXT REFERENCES orders(id) ON DELETE CASCADE,
  CHECK (order_id IS NULL OR step = 2 OR NOT needs_second)
);
CREATE INDEX IF NOT EXISTS confirmations_user ON confirmations(user_id);

CREATE TABLE IF NOT EXISTS conversations (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state      JSONB NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversations_user ON conversations(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id              SERIAL PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content         TEXT NOT NULL,
  extras          JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, id);

CREATE TABLE IF NOT EXISTS group_sessions (
  code         TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL
);
`;
