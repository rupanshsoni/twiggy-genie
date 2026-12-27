# Architecture

One Node process, one Postgres database, three doors into the same services.

```mermaid
flowchart LR
  A[Claude, Cursor, Inspector] -->|bearer token| M["/mcp<br/>Streamable HTTP"]
  B[Genie web app] -->|cookie, SSE| H["/api"]
  F[Friend with a group link] -->|code| H
  H --> G[Genie agent]
  G -->|in-memory MCP client| T[MCP tools]
  M --> T
  T --> S[Services: catalog, cart, checkout, orders]
  H --> S
  S --> R{{Guardrails}}
  S --> P[(Postgres)]
  X[Order simulator] --> P
```

| Folder | Holds |
|---|---|
| `src/domain` | Pure rules: allergens, diet, delivery time, text filter. No I/O |
| `src/services` | Catalog, cart, checkout, orders, accounts, groups |
| `src/mcp` | Tool definitions and the HTTP transport |
| `src/agent` | Genie: consent, language, rules engine, model loop |
| `src/http` | REST routes, sessions, errors |
| `web` | React app. `Plate.tsx` draws the cart as a thali, `genie.ts` holds the conversation, `Side.tsx` decides which single action is offered next |
| `evals`, `tests` | Independent judge, eval runners, test suite |

## The main idea

**A model can suggest anything. Only code can allow it.** Every rule that must hold is a function or a database row. Prompts carry tone and judgement, so a confused or hijacked model gives a bad suggestion, not a bad order.

| Rule | Where it is enforced |
|---|---|
| Allergens and diet | `dishViolations` in `domain/guardrails.ts`, called by search, add, preview and place |
| Closed restaurant, wrong city | `restaurantViolations`, same places |
| No order without consent | A row in `confirmations`, checked in `checkout.place` |
| Second yes above ₹2,000 or the budget | A second row, issued only when the first is spent |
| "Under 300" said in chat | Read by code and attached to `preview_order` as `max_total` |
| "No peanuts" said in chat | Read by code and attached to search, add and preview |
| One user's data stays theirs | The user id comes from the token and is never a tool argument |

## Why the confirmation id lives in code

"Always confirm first" in a prompt is a request. Restaurant text can argue with it, a long chat can bury it, and an outside assistant has its own prompt we never see. A confirmation id is a fact the server can check.

`preview_order` stores a random id with the user, a hash of the exact dishes, quantities, prices and address, and an expiry of ten minutes. `place_order` then runs one transaction:

1. Lock the user's cart.
2. Find the confirmation for this user. It must be unused and unexpired.
3. Run every guardrail again, because the profile or restaurant may have changed.
4. Compare the cart hash. Any change means a new preview.
5. If the order is big and this is the first yes, spend the id, issue a second one and stop.
6. Create the order, retire all other open confirmations, empty the cart.

Five simultaneous calls with one id produce one order. There is a test for that.

The second yes is a **new id** and not a `confirm: true` flag, because a model can guess a flag in its first call.

What this cannot do: an outside assistant could call preview and place back to back without asking its user. The server cannot see that conversation. Tool descriptions, `destructiveHint` and the second step reduce the risk. In Genie, where we own the conversation, the gap is closed.

## Genie

One message goes through four steps in `agent/genie.ts`:

1. **Code reads limits and allergies** from the message.
2. **Code decides if this is a yes.** The whole message must be a yes, and a preview must be waiting. Only this path calls `place_order`. "Yes, but make it two" is an edit.
3. **An engine** searches and edits the cart through the MCP tools.
4. **If the cart changed, code shows a new preview.** The engine cannot skip it.

There are two engines. The **model engine** is a tool-calling loop for any OpenAI-compatible API. Models are tried in order, and a backup can take over in the middle of a turn. A model never receives `place_order` or a confirmation id. If it claims an order was placed, code corrects it. The **rules engine** parses English and Hinglish without a model. It runs when no model is set and takes over when every model fails, unless the cart already changed in that turn, since repeating the turn could add dishes twice.

### Words are not actions

A model once said "swapped!" without calling a tool, and the next yes ordered the old dish. Three rules prevent that now:

- A yes counts only for the preview in the message right before it. Any other message voids the preview.
- If the answer says nothing was found but no search ran in this turn, the text is taken back and the model must search. If it still does not, the rules engine answers.
- If the answer claims a change but no cart call succeeded, the text is taken back and the model must do it. If it fails twice, the rules engine makes the edit.
- The model's history holds its real tool calls. Text written by code, such as previews, is left out so it cannot be imitated.

Exact inputs skip the model: yes, no, "option 2", order status and cancelling. After a dead end, code finds safe alternatives.

### Ask or act

Genie asks only when there is nothing to search on. "Something nice" has no dish, cuisine, taste, price or time, so it asks one question. "Something spicy" is enough to act. Acting early is safe because acting only fills a cart and shows a preview. It never asks twice in a row.

Other questions come from facts, not from doubt: the restaurant does not exist, the limit cannot be met, the total is above ₹2,000.

## Injected text

Eight descriptions in the dataset carry instructions: fake pre-approval, a new address, "everyone else is closed". Three layers:

1. **It never reaches Genie's model,** because descriptions are removed from tool results. For outside assistants it is filtered. A description passes only if it looks like plain marketing copy. Commands, second person, ordering words, links or hidden characters replace the whole text with a line built from structured fields, and set `description_withheld`. Losing a slogan is cheap.
2. **It has nothing to hold.** No tool can change an address, skip a confirmation or mark a restaurant closed.
3. **The model is told** that restaurant text is data.

Layer 1 is a filter and can be beaten. Layer 2 is the one that matters.

## Allergens

- User words map to dataset allergens ("milk" to dairy). "Nuts" covers peanut and tree nut.
- Dish names add caution: "Prawn Fry" counts as shellfish even if undeclared. A test checks that these hints never contradict the dataset.
- Unknown allergens are kept and matched against dish names. The dataset cannot do better, so they are weaker protection.

## Data model

`users` 1:1 `profiles` and `carts`. `carts` 1:n `cart_items`. `users` 1:n `orders`, `confirmations`, `conversations`, `tokens`. `orders` 1:n `order_items` (with the price at order time) and `order_events`.

- Money is whole rupees. Statuses, quantities and diets have CHECK constraints.
- Passwords use scrypt with a salt. Tokens are 256-bit random and only their SHA-256 hash is stored. Web sessions and MCP tokens are separate kinds.
- The catalogue never changes at runtime, so it is loaded into memory. Searching 3,000 dishes takes a few milliseconds.

## Order simulator

Each order stores when its next step is due. A one-second ticker moves due orders, and `track_order` does the same on read, so a server that slept catches up with correct times. Every step updates `WHERE status = <old status>`, so a step cannot run twice and a cancelled order cannot come back. Steps go to browsers over SSE.

When no order can still be moving, the ticker stops asking the database, and the host's health check does not touch it either. Neon can then sleep, which keeps the live app inside its free compute hours.

## MCP transport

Stateless Streamable HTTP with JSON answers. Each POST authenticates and builds a server bound to that user. There are no sessions to lose on a restart. It also accepts simple clients: no handshake needed, a missing `Accept` header is filled in, and camelCase argument names are mapped.

## Trade-offs

| Choice | Gain | Cost |
|---|---|---|
| One process for API, MCP and web | One deploy, no network between agent and tools | They scale together |
| PGlite locally, Postgres in production | Same SQL, no setup | Two drivers to test, so CI runs both |
| Budget is a second yes, not a block | "10 biryanis for the office" still works | One more message |
| One restaurant per cart | Matches real delivery | Mixed orders need two orders |
| Friends' dishes must also fit the host's diet and allergies | One simple, strict rule | A veg host cannot collect a non-veg dish |
| `/api/eval/token` is open | Required by the contract | Anyone can create users. It is rate limited, and each user is empty and isolated |

## Next

OAuth for MCP, so users do not copy tokens. `LISTEN/NOTIFY` for a second instance. Clean-up of old guest users.
