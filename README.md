# Twiggy Genie

[![CI](https://github.com/rupanshsoni/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/rupanshsoni/twiggy-genie/actions/workflows/ci.yml)

Order food from any AI assistant, over MCP. Say "something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian" in Claude, Cursor or Twiggy's own chat, and get the right dish, a preview, and an order only after you say yes.

By Rupansh Soni, for India AI Open Round 2 (AI Engineer, Build).

| | |
|---|---|
| **Commerce API** | Restaurants, menus, carts, orders, order simulator. Express, TypeScript, Postgres |
| **MCP server** | `/mcp`, Streamable HTTP, one bearer token per user, 11 tools with typed inputs and outputs |
| **Genie** | Streaming web chat on the same MCP tools, with a visible tool trace and a live cart |

Live app: _add the URL after deploying_

## Run it

Needs Node 22 or newer. No database, key or `.env` is required.

```bash
git clone https://github.com/rupanshsoni/twiggy-genie.git
cd twiggy-genie
npm ci
npm run build
npm start          # http://localhost:8080
```

The app uses embedded Postgres (PGlite) until `DATABASE_URL` is set, and the built-in rules engine until an LLM is set. For a model, copy `.env.example` to `.env` and fill in `LLM_PROVIDER` (`gemini`, `groq`, `openrouter`), `LLM_API_KEY` and `LLM_MODEL`.

For development, run `npm run dev` and `npm run dev:web` side by side.

## Get a test token

```bash
curl -X POST http://localhost:8080/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_mcp_...","expires_at":"...","mcp_url":"http://localhost:8080/mcp"}
```

Each call creates a new user with that profile. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. Shortcut: `npm run token -- --diet jain --allergens soy`. In the app, use **Connect an assistant** to get a token for your own account.

## Connect a client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:8080/mcp --transport http \
  --header "Authorization: Bearer TOKEN" --method tools/list
```

**Cursor**, in `.cursor/mcp.json`

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:8080/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

**Claude Desktop**, in `claude_desktop_config.json`

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "http://localhost:8080/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
  "env": { "TWIGGY_AUTH": "Bearer TOKEN" }
} } }
```

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Filters: text, cuisine, veg, Jain, price, rating, delivery time, spice, extra allergens. Returns only dishes this user can eat, and lists unsafe matches with the reason |
| `get_menu` | Full menu. Every dish says if this user can order it, and why not |
| `add_to_cart` | Refuses allergens, diet conflicts, closed restaurants, other cities |
| `update_cart_item` | Exact quantity. 0 removes |
| `view_cart` | Items, total, delivery time |
| `preview_order` | Checks everything and returns a `confirmation_id`. Optional `max_total` |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 or the user's budget it asks for a second confirmation |
| `track_order`, `cancel_order` | Status and timeline. Cancel until cooking starts |
| `get_profile`, `get_past_orders` | Diet, allergies, budget; past orders and "the usual" |

Refusals are tool errors with a stable code, for example `{"error":{"code":"ALLERGEN_CONFLICT","message":"..."}}`.

**The second confirmation.** For a big order, the first `place_order` places nothing. It answers `SECOND_CONFIRMATION_REQUIRED` with a new `confirmation_id`. Ask the user again, then call `place_order` with the new id.

## Evals

```bash
npm run eval                                    # the 40 sample intents, end to end
npm run eval -- --file evals/heldout.json       # 20 other phrasings
npm run eval:mcp                                # 15 trap tasks through the official MCP client
npm run eval:mcp -- --url https://your-app      # the same tasks against a deployment
```

A scripted user talks to Genie over HTTP, picks options and says yes. The judge ([evals/oracle.ts](evals/oracle.ts)) reads the raw dataset and the orders API. It shares no code with the guardrails and ignores what Genie claims.

**Rules engine**, measured on a laptop with embedded Postgres:

| | First run | Now | Held-out |
|---|---|---|---|
| Intents | 40 | 40 | 20 |
| Task success | 23/40 | **40/40** | **20/20** |
| Constraint violations | 0 | **0** | **0** |
| Average tool calls per task | 3.25 | 4.97 | 4.55 |
| Latency per message, p50 / p95 | 10 / 18 ms | 10 / 18 ms | 6 / 10 ms |
| LLM cost per task | $0 | $0 | $0 |

MCP trap tasks: **15/15**. All result files are in [evals/results](evals/results).

How to read these numbers:

- They measure the **rules engine**, not a language model. That is why cost is zero and latency is in milliseconds. **No model has been evaluated yet.** Set one in `.env` and run `npm run eval`; success, tokens and cost are saved to a file named after the model. The model loop itself is tested against a scripted provider.
- The rules engine was fixed against these 40 intents, so 40/40 is not a generalisation score. The held-out set passed on its first run, but the same author wrote it knowing the parser. Expect real users to do worse.
- Between the two runs the judge was corrected too: it expected food that some cities do not sell. Details below.

### Failures and what changed

| Failure | Cause | Change |
|---|---|---|
| **#15** "chicken biryani for two" in Delhi put Chicken Kathi Rolls in the cart | Search matched "chicken" in the dish and "biryani" in the shop name *Biryani Express*. Delhi has no biryani restaurant | A query must match food or a restaurant name, never a mix. Genie now says it is not available and offers the closest dishes |
| **#34** "a dessert under 150" in Hyderabad offered ₹272 dishes as "safe for you" | When nothing matched, the last fallback search silently dropped the price limit. No safe dish there costs ₹150 or less | Genie says the limit cannot be met, names the cheapest price, and asks before going above it |
| **#27 to #40** got no answer | The chat rate limit counted per IP address, so 40 users on one machine shared it | Limits count per signed-in user |
| **#10, #20** failed although Genie was right | The judge assumed every city sells Chinese food and desserts. Hyderabad and Mumbai do not | The judge checks what the city sells first |

## Tests

```bash
npm test             # 98 tests: domain rules, HTTP API, MCP protocol, both agent engines
npm run typecheck
```

Set `TEST_DATABASE_URL` to run them against a real Postgres server. CI runs both, plus the evals, and boots the Docker image and runs the MCP tasks against it.

## Deploy

`render.yaml` and `Dockerfile` are included.

1. Create a Postgres database, for example on Neon, and copy its connection string.
2. In Render choose **New > Blueprint**, pick this repository, and set `DATABASE_URL`. Add the `LLM_*` values if you want a model.
3. Run `npm run eval:mcp -- --url https://your-app.onrender.com`.

Any other host works with the Dockerfile. Set `PUBLIC_URL` there so the app shows the right MCP address. Schema and dataset load on first boot.

## Extras

Voice in and out (browser speech engines), Hinglish ("do plate biryani bhej do"), group orders over a shared link, suggestions by time of day in India, "my usual", and order updates pushed into the chat.

## Choices and limits

- **Delivery time** = slowest dish + travel. Travel is straight-line distance × 1.3 at 25 km/h.
- **Open or closed** follows `is_open`, as the dataset README says. `open_hours` is shown but not enforced.
- **Prices are final.** The dataset has no fees, so none are added.
- **Areas instead of geocoding.** Users pick one of four areas per city, and the typed address is only a label.
- **The order simulator** takes about 3.5 minutes. Change it with `SIM_STAGE_SECONDS`.
- **One app instance.** Live updates use an in-process event bus. A second instance would need Postgres `LISTEN/NOTIFY`.
- **No email verification or password reset**, and no payments.

More on the design: [ARCHITECTURE.md](ARCHITECTURE.md).
