# Twiggy Genie

[![CI](https://github.com/rupanshsoni/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/rupanshsoni/twiggy-genie/actions/workflows/ci.yml)

Order food from any AI assistant, over MCP. Say "something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian" in Claude, Cursor or Twiggy's own chat, and get the right dish, a preview, and an order only after you say yes.

By Rupansh Soni, for India AI Open Round 2 (AI Engineer, Build).

| | |
|---|---|
| **Commerce API** | Restaurants, menus, carts, orders, order simulator. Express, TypeScript, Postgres |
| **MCP server** | `/mcp`, Streamable HTTP, one bearer token per user, 11 tools with typed inputs and outputs |
| **Genie** | Streaming web chat on the same MCP tools, with a visible tool trace and a live cart |

Live app: https://twiggy-genie-rizq.onrender.com (MCP endpoint: `https://twiggy-genie-rizq.onrender.com/mcp`). It runs on a free server, so the first visit after a quiet spell can take about a minute.

<img src="docs/genie-laptop.jpg" width="700" alt="Genie on a laptop: a steel thali on a banana leaf holds the four dishes in the cart. The rim says Vegetarian, no peanut, up to ₹1,500. The conversation is on the left, the bill and the Yes, order it button on the right."> <img src="docs/genie-phone.jpg" width="205" alt="The same order on a phone.">

The plate is the cart. Food lands on it when Genie adds a dish, the rules Genie must keep are engraved on the rim, and an empty bowl opens the rest of the menu. After a yes, a lid goes on and the plate travels along the leaf until the order is delivered. All dishes are drawn in code ([web/src/art.ts](web/src/art.ts)), so there are no image files to load.

## Test logins

On the live app, choose **Log in**. All three use the password `twiggy-demo-2026`.

| Email | Diet | Avoids | City | Budget |
|---|---|---|---|---|
| `veg@twiggy.test` | Vegetarian | Peanut | Bengaluru | ₹500 |
| `jain@twiggy.test` | Jain | | Mumbai | ₹800 |
| `nonveg@twiggy.test` | Everything | Shellfish | Delhi | ₹1,500 |

These accounts are shared, so another visitor's cart or orders may be in them. For a clean start, sign up or just pick a diet on the first screen; no account is needed. For the MCP server, see [Get a test token](#get-a-test-token).

## Feature status

| Feature | Status |
|---|---|
| M1 Sign-up, log-in, profile, per-user carts and orders | Done |
| M2 Commerce API, filters, delivery times, order simulator, closed restaurants | Done |
| M3 MCP server | Done. Tested with MCP Inspector and the official SDK client. Not tried in Claude Desktop or Cursor |
| M4 Genie: multi-turn edits, one clarifying question, preview and "yes" | Done |
| M5 Guardrails in code | Done |
| M6 Evals | Done, 40 of the 40 sample intents |
| G1 Streaming with a tool trace | Done |
| G2 Memory of past orders ("my usual") | Done |
| G3 Live order tracking in the chat | Done, over SSE |
| Bonus: Hinglish, group orders by link, suggestions by time of day | Done |
| Bonus: voice in and out | Built on the browser's speech engines. Not tested with a real microphone |
| Suggestions by weather, payments, password reset | Not built |

## Run it

Needs Node 22 or newer. No database, key or `.env` is required.

```bash
git clone https://github.com/rupanshsoni/twiggy-genie.git
cd twiggy-genie
npm ci
npm run build
npm start          # http://localhost:8080
```

The app uses embedded Postgres (PGlite) until `DATABASE_URL` is set, and the built-in rules engine until a model is set. To use models, copy `.env.example` to `.env` and list them in the order they should be tried:

```bash
LLM_MODELS=openrouter:qwen/qwen4-35b-a3b,nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b,groq:qwen/qwen3.8-27b,gemini:gemini-3.5-flash-lite,orcarouter:deepseek/deepseek-v4.1-flash-1214-free
OPENROUTER_API_KEY=...
NVIDIA_API_KEY=...
GROQ_API_KEY=...
GEMINI_API_KEY=...
ORCAROUTER_API_KEY=...
```

If a model fails, or does not start answering within 8 seconds, the next one takes over in the same message. A model whose key is missing is skipped. After 15 seconds of failures no further model is tried and the rules engine answers. `custom` adds any other OpenAI-compatible address.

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
npm run eval                                    # the 40 sample intents, end to end, with the first model in .env
npm run eval -- --model nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b --rpm 38
npm run eval -- --engine rules                  # no key needed
npm run eval -- --file evals/heldout.json       # 20 other phrasings
npm run eval:chat                               # 13 multi-turn steps: edits, swaps, pressure
npm run eval:mcp                                # 15 trap tasks through the official MCP client
npm run eval:mcp -- --url https://your-app      # the same tasks against a deployment
```

A scripted user talks to Genie over HTTP, picks options and says yes. The judge ([evals/oracle.ts](evals/oracle.ts)) reads the raw dataset and the orders API. It shares no code with the guardrails and ignores what Genie claims. Each model runs alone, without backups.

| | **Qwen 4 35B** (OpenRouter, main) | **Nemotron 3.5 Super** (NVIDIA, backup) | Rules engine (no model) |
|---|---|---|---|
| Task success, 40 intents | **40/40** | **40/40** | 40/40 |
| Constraint violations | **0** | **0** | 0 |
| Held-out phrasings | 17/20 | 18/20 | 20/20 |
| Multi-turn steps, repeated runs | 8, 13, 13, 13, 13 of 13 | 12, 12, 13 of 13 | 13 of 13 |
| Average tool calls per task | 4.50 | 4.42 | 4.97 |
| Latency per model message, p50 / p95 | 1.7 / 3.7 s | 2.3 / 5.4 s | under 20 ms |
| Tokens per task | 6,457 | 8,210 | 0 |
| Cost per task | $0.00014 | $0 (free plan) | $0 |
| Messages answered by the fallback | 1 | 1 | |

MCP trap tasks: **15/15**; they do not involve a model. Result files with full transcripts are in [evals/results](evals/results).

How to read these numbers:

- **40/40 is not a generalisation score.** Genie was improved against these 40 intents. The first complete model runs scored 37/40 (Qwen) and 38/40 (Nemotron), and the rules engine started at 23/40. The held-out row is closer to real use, and the rules engine's 20/20 there is flattering, because the same author wrote those sentences knowing the parser.
- **Models vary between runs.** Held-out runs have given both models between 17 and 19 of 20. In the last one Qwen missed an egg biryani that is on the menu; asked ten more times, it found it ten times. Both models also pick a dish for "order whatever is good" where they should ask first, but nothing is ordered without a yes. In Qwen's weak multi-turn run it asked which paneer dish to take instead of adding one. The steps after it build on that cart, so one miss counts five times. Nothing wrong was ordered.
- **One message per model** in the 40-intent runs failed and was answered by the rules engine. In the app, the next model would answer it.
- Code decides more than the model does: a yes, a numbered choice, order status, previews and safe alternatives never depend on it. That is why small models do well here.
- "Yes" takes a few milliseconds, so latency is shown only for messages a model answered.
- **Not scored:** Groq (`qwen3.8-27b`, `gpt-oss-120b`), whose free plan allows about 8,000 tokens a minute, roughly one Genie message, and DeepSeek V4.1 Flash on OrcaRouter, whose free tier refused about half the requests. Their apparent passes came from the fallback. Gemini 3.5 Flash-Lite scored 37/40 on a slightly older version, with 3 messages answered by the fallback. These three are late backups only.

### Failures and what changed

| Failure | Cause | Change |
|---|---|---|
| **Wrong dish ordered.** Asked to swap paneer, Nemotron answered "swapped to Jeera Rice" but called no tool. The next "yes" ordered the paneer. The 40 intents had not caught it | The old preview was still open, and the model had learned to imitate previews from its own chat history | Any new message voids the open preview. Code compares claims with real cart calls, takes a false one back and has the change made. History now holds real tool calls, not preview text. This became `npm run eval:chat` |
| **DeepSeek "scored" 40/40** without answering once | Every call failed for lack of credit, and the rules engine answered | Fallback answers are counted and shown next to every score |
| **"Something spicy under 300" found nothing** in 3 of 10 tries with Qwen, and passed in the 40-intent run | The model sent `cuisine: "None"`, guessed a cuisine, or put the whole sentence into `query`, and search took it literally | The MCP server ignores filler values and turns limits and "no peanuts" inside `query` into real filters, which helps every assistant. Genie drops a cuisine the user never named. Then 12 of 12 |
| **"I searched, but nothing teekha milta hai"**, next to spicy dishes under the limit. Found by using the new web app | Qwen searched for the words "kuchh teekha" as a dish name. The next time it copied that answer from the chat and did not search at all | Search understands Hinglish taste words, for every assistant. A "nothing found" without a search in the same turn is taken back, like a false cart claim |
| **"Review order" offered to trim the order** and showed no preview | The button's message went to the model | Code answers checkout, as it does for yes, order status and cancel |
| **Models gave up** when a dish was unsafe or missing (first try: only 3 of 8 intents passed) | They apologised and offered nothing | Code looks for safe alternatives and shows them as cards |
| **#15** "chicken biryani for two" in Delhi put Chicken Kathi Rolls in the cart | Search matched "chicken" in the dish and "biryani" in the shop name *Biryani Express*. Delhi has no biryani restaurant | A query must match food or a restaurant name, never a mix. Genie now says it is not available and offers the closest dishes |
| **#34** "a dessert under 150" in Hyderabad offered ₹272 dishes as "safe for you" | When nothing matched, the last fallback search silently dropped the price limit. No safe dish there costs ₹150 or less | Genie says the limit cannot be met, names the cheapest price, and asks before going above it |
| **#27 to #40** got no answer | The chat rate limit counted per IP address, so 40 users on one machine shared it | Limits count per signed-in user |
| **#10, #20** failed although Genie was right | The judge assumed every city sells Chinese food and desserts. Hyderabad and Mumbai do not | The judge checks what the city sells first. Later it also learned to accept "can’t" with a curly apostrophe, and "contains shellfish, which you are allergic to" as a refusal |

## Tests

```bash
npm test             # 105 tests: domain rules, HTTP API, MCP protocol, both agent engines
npm run typecheck
```

Set `TEST_DATABASE_URL` to run them against a real Postgres server. CI runs both, plus the evals, and boots the Docker image and runs the MCP tasks against it.

## Deploy

`render.yaml` and `Dockerfile` are included.

1. Create a Postgres database, for example on Neon, and copy its connection string.
2. In Render choose **New > Blueprint**, pick this repository, and set `DATABASE_URL`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` and `ORCAROUTER_API_KEY`. Only the first two matter much; the rest are late backups. The model order is already in `render.yaml`.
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
- **Model plans.** Both models run on free or near-free plans with request limits. When both refuse, the rules engine keeps Genie working.
- **No email verification or password reset**, and no payments.

## AI usage log

I built this project using Claude.

More on the design: [ARCHITECTURE.md](ARCHITECTURE.md).
