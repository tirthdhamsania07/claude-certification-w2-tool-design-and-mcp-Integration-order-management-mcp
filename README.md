# Order Management MCP Server

A small **MCP (Model Context Protocol) server** for a sample order system. It has three tools and 8 fake orders kept in memory. No database, no API key and no Docker are needed.

Any MCP client can connect to it: the MCP Inspector, Claude Code, or claude.ai through a custom connector.

Built for **W2 – Day 11 & Day 12 (22–23 Dec 2026)** of the Claude certification track: *Tool Design and MCP Integration*. Day 12 hardens the server: every failure — including schema validation — uses one structured error envelope, `cancel_order` supports idempotency keys, and a misuse test log records each bad input with the exact error returned.

## The three tools

| Tool | You give it | What it does |
|---|---|---|
| `get_order` | `order_id` | Returns one order's full details. Unknown ID → `ORDER_NOT_FOUND`. |
| `list_orders_by_customer` | `customer`, `limit` (optional) | Returns that customer's orders. Name matching ignores case and accepts part of a name, so `Rahul`, `rahul` and `Ra` all work. Returns 10 orders by default, at most 50. No match is a success with an empty list, not an error. |
| `cancel_order` | `order_id`, `idempotency_key` (optional) | Cancels an order that is `pending` or `processing`. Shipped, delivered or already cancelled orders are refused and stay unchanged. With an `idempotency_key`, repeating the same request returns the original success result (`idempotent_replay: true`) without cancelling twice. |

Every tool has a clear description, a strict input schema (extra fields are rejected) and structured error messages. Full inputs, outputs and error samples are in [`TOOL_CONTRACTS.md`](./TOOL_CONTRACTS.md).

## Error contract

Every failure — schema validation, business rule or unexpected exception — comes back as an MCP result with `isError: true` and one JSON text block:

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_CANCELLABLE",
    "message": "Order ORD-1001 is shipped and can no longer be cancelled. No change was made.",
    "next_step": "Do not retry this cancellation. Tell the user the order is already shipped and only pending or processing orders can be cancelled.",
    "retryable": false,
    "current_status": "shipped",
    "cancellable_statuses": ["pending", "processing"]
  }
}
```

- `code` — stable, machine-readable identifier (see table below).
- `message` — what went wrong, safe to show to the user (long echoed inputs are shortened).
- `next_step` — what the model should do now.
- `retryable` — `true` only for `INTERNAL_ERROR`; `false` for every misuse or business-rule failure.
- `current_status` and `cancellable_statuses` — included only on `ORDER_NOT_CANCELLABLE`.

| Code | Where it comes from | Meaning |
|---|---|---|
| `INVALID_INPUT` | schema validation, or service checks on optional arguments | Missing required field, wrong type, unknown extra field, `customer` shorter than 2 characters, `limit` outside 1–50 or not an integer, empty/whitespace-only `idempotency_key` |
| `INVALID_ORDER_ID` | service | ID does not match `ORD-` + four digits |
| `ORDER_NOT_FOUND` | service | ID is well-formed but no such order exists |
| `INVALID_CUSTOMER` | service | `customer` has fewer than 2 non-whitespace characters after trimming (e.g. `"   "`) |
| `INVALID_LIMIT` | service | `limit` outside 1–50 or not an integer (only reachable when calling the service directly) |
| `ORDER_NOT_CANCELLABLE` | service | Order is `shipped`, `delivered` or already `cancelled`; includes `current_status` and `cancellable_statuses` |
| `IDEMPOTENCY_KEY_CONFLICT` | service | The same `idempotency_key` was already used for a different `order_id` |
| `INTERNAL_ERROR` | handler wrapper | Unexpected exception; generic message, `retryable: true` |

The MCP SDK normally reports schema failures as plain text (`Input validation error: ...`) before a handler runs. `src/server.ts` replaces that hook on its server instance and converts them to `INVALID_INPUT` with the same JSON shape, while the strict JSON Schema advertised in `tools/list` stays unchanged. Unexpected exceptions inside a handler are caught and returned as `INTERNAL_ERROR`; details are logged to stderr only.

### Idempotent cancellation

- Send `idempotency_key` (1–200 characters, trimmed) with `cancel_order`. The first successful cancellation is stored under that key and returns `{ ok: true, order_id, previous_status, new_status: "cancelled", order }`.
- Repeating the same `order_id` with the same key returns the stored result plus `idempotent_replay: true`, with no additional state change.
- Reusing the key for a different order returns `IDEMPOTENCY_KEY_CONFLICT` and changes nothing.
- Already cancelled orders with a new (or no) key return `ORDER_NOT_CANCELLABLE` as before.
- Only successful cancellations are stored; a refused attempt changed nothing and is simply evaluated again on retry. The key store is in memory, like the orders, so restarting the server clears both.

## How it works

1. The client gives the model each tool's name, description and input schema.
2. The model picks a tool and arguments from what the user asked.
3. The client sends that call to this server.
4. The server checks the input, runs the rule in `order-service.ts` and sends JSON back.
5. The model reads the result and answers the user.

There are two ways in, using the same server and the same tools:

- **stdio** (`src/index.ts`) — for local clients like MCP Inspector and Claude Code, which start the server as a child process.
- **HTTP** (`src/http.ts`) — the server is served at `/mcp` so a remote client like claude.ai can reach it through a tunnel.

## Run it on your computer

Needs Node.js 20 or newer. Run from the project folder:

```bash
npm install
npm test                # smoke test over stdio -> 47/47 passed (saved in tests.log)
npm run test:misuse     # 26 misuse cases -> writes misuse.log + MISUSE_TEST_LOG.md
npm start               # stdio server; prints a banner and waits for a client (Ctrl+C stops it)
npm run typecheck       # optional type check
```

`npm start` looks stuck after the banner. That is normal: it is waiting for a client to talk to it.

## Misuse test log

[`MISUSE_TEST_LOG.md`](./MISUSE_TEST_LOG.md) is the Day 12 deliverable: a Pass/Fail table plus the raw input and returned JSON for every case. `npm run test:misuse` starts the real server over stdio and covers:

| Area | Cases |
|---|---|
| Missing fields | `get_order {}`, `list_orders_by_customer {}`, `cancel_order {}` → `INVALID_INPUT` |
| Wrong types | numeric `order_id`, string `limit` → `INVALID_INPUT` |
| Extra fields | `debug`, `status`, `new_status` → `INVALID_INPUT` |
| Unknown / bad IDs | `"123"` → `INVALID_ORDER_ID`; `"ORD-9999"` → `ORDER_NOT_FOUND` |
| Oversized input | 10,000-character `order_id` → `INVALID_ORDER_ID` with a shortened echo |
| Business rules | cancel `shipped` (ORD-1001), `delivered` (ORD-1003), already `cancelled` (ORD-1008) → `ORDER_NOT_CANCELLABLE`, order unchanged |
| Idempotency | success with key → duplicate same key replays `idempotent_replay: true` → same key on another order → `IDEMPOTENCY_KEY_CONFLICT` → new key on a cancelled order → `ORDER_NOT_CANCELLABLE` |
| Idempotency key input | whitespace-only `"   "` and empty `""` keys → `INVALID_INPUT`, order unchanged |

The log also lists cases from the reading list that are **N/A** for this sample server: accessing another user's order (no login or ownership model), zero stock (no inventory model) and service timeout (no external service; everything is synchronous in memory). Invalid raw JSON-RPC is rejected by the MCP protocol before any tool runs.

The full raw console output is in [`misuse.log`](./misuse.log).

## Try it with MCP Inspector

The Inspector starts the server itself, so do not run `npm start` first.

```bash
npx @modelcontextprotocol/inspector npx tsx src/index.ts
```

Click **Connect** → **Tools** → pick a tool → enter arguments → **Run**.

| Tool | Arguments | What you should see |
|---|---|---|
| `get_order` | `{"order_id":"ORD-1001"}` | Rahul's Laptop, `shipped`, 55000 |
| `get_order` | `{"order_id":"ORD-9999"}` | `ORDER_NOT_FOUND` |
| `get_order` | `{}` | `INVALID_INPUT` (structured JSON, not plain text) |
| `list_orders_by_customer` | `{"customer":"Ra"}` | 3 orders: ORD-1001, ORD-1005, ORD-1007 |
| `cancel_order` | `{"order_id":"ORD-1002"}` | success, `pending` → `cancelled` |
| `cancel_order` | `{"order_id":"ORD-1002","idempotency_key":"demo-1"}` then the same again | first: success; second: same success with `idempotent_replay: true` |
| `cancel_order` | `{"order_id":"ORD-1001"}` | refused, `ORDER_NOT_CANCELLABLE` (already shipped) |

No browser? Use the command-line mode:

```bash
npx @modelcontextprotocol/inspector --cli npx tsx src/index.ts --method tools/list
```

On Windows, if a program cannot run `npx` directly, use `cmd /c npx tsx src/index.ts` as the command.

## Try it with Claude Code

From the project folder, register the server as a local stdio MCP server:

```bash
claude mcp add order-management -- cmd /c npx tsx src/index.ts
```

Or with an absolute path, so it works from any folder:

```bash
claude mcp add order-management -- cmd /c npx tsx "D:\Claude Cerification\daily task\22 Dec 2026 - 23 Dec 2026\claude-certification-w2-tool-design-and-mcp-Integration-order-management-mcp\src\index.ts"
```

Check the registration, then start Claude Code and look at `/mcp`:

```bash
claude mcp list
claude
```

`/mcp` should show `order-management` as connected with the three tools `get_order`, `list_orders_by_customer` and `cancel_order`.

Things to try in a Claude Code session (each MCP tool call asks for permission the first time — approve read-only calls, and try **denying** `cancel_order` once to see that the call is blocked):

- "Show me order ORD-1001." → calls `get_order`
- "List orders for Rahul." → calls `list_orders_by_customer`
- "Use get_order with order_id 123." → returns `INVALID_ORDER_ID`; Claude explains it in plain language
- "Cancel order ORD-1001." → returns `ORDER_NOT_CANCELLABLE` (already shipped)
- "Cancel order ORD-1002, then show me ORD-1002." → approve `cancel_order`; status becomes `cancelled`
- Restarting the server resets the in-memory orders.

## Try it from claude.ai

claude.ai cannot start a program on your computer, so it needs a public HTTPS URL. We use **ngrok** to give the local HTTP server a temporary public address.

You need ngrok installed and your authtoken saved once with `ngrok config add-authtoken <token>`.

**Window 1 — start the tunnel**

```powershell
ngrok http 3000
```

Copy the hostname from the `Forwarding` line, for example `ab12-cd34.ngrok-free.app` (no `https://`).

**Window 2 — start the server with that hostname allowed**

```powershell
cd "D:\Claude Cerification\daily task\22 Dec 2026 - 23 Dec 2026\claude-certification-w2-tool-design-and-mcp-Integration-order-management-mcp"
$env:TUNNEL_HOST='ab12-cd34.ngrok-free.app'
npm run start:http
```

Two lines should appear. The second one ends with `https://<your-host>/mcp` — that is the URL to use.

- `TUNNEL_HOST` must match the current ngrok hostname, otherwise requests get `403 Invalid Host`. Set it in the same window, right before `npm run start:http`.
- Optional: set `$env:MCP_AUTH_TOKEN='a-long-random-string'` before starting. Every request then needs `Authorization: Bearer <token>`, otherwise it gets `401`.

**In claude.ai**

1. Open **Connectors** (`claude.ai/customize/connectors`) → **Add** → **Add custom connector**.
   On a work (Team/Enterprise) account this option may be disabled, or the connector may say "Not available to org members" — only an org Owner can add connectors there. A personal account works directly.
2. **Name:** `Order Management`
3. **URL:** `https://ab12-cd34.ngrok-free.app/mcp` (your hostname, ending in `/mcp`)
4. **Sign-in:** **No sign-in** (or **API key** → `Authorization: Bearer` → your token if you set `MCP_AUTH_TOKEN`). Leave transport at its default.
5. Click **Add**, then **Connect** if shown. **Tool permissions** should list the three tools.
6. Start a **new chat** → **+** → **Connectors** → turn **Order Management** ON, then ask:
   - "Show me order ORD-1001."
   - "List orders for Ra."
   - "Cancel order ORD-1002."
   - "Show me order ORD-1002."
   - "Cancel order ORD-1001." (should be refused)
   Approve each tool call when Claude asks.

Keep both windows open while testing. When done, press `Ctrl+C` in both and remove the connector in claude.ai. A free ngrok hostname changes every time ngrok starts — restart Window 2 with the new host and add the connector again with the new URL.

## Project files

```
src/
├── index.ts                  # stdio entry point (local clients)
├── http.ts                   # HTTP entry point for claude.ai (Express + ngrok)
├── server.ts                 # creates the server, registers the 3 tools, wraps SDK validation errors into INVALID_INPUT
├── types/order.ts            # order shape, statuses, error codes, ToolError contract
├── data/orders.ts            # 8 sample orders in memory
├── services/order-service.ts # rules: getOrder, listOrdersByCustomer, cancelOrder (+ idempotency store)
└── tools/                    # one file per tool: description, schema, handler
    └── tool-utils.ts         # result envelope helpers, structured internal/validation errors
tests/
├── smoke.ts                  # 47 checks against the real server over stdio
└── misuse.ts                 # 26 misuse cases; writes misuse.log + MISUSE_TEST_LOG.md
tests.log                     # real smoke test output (npm test)
misuse.log                    # real misuse console output (npm run test:misuse)
MISUSE_TEST_LOG.md            # Pass/Fail table + raw input/error JSON for each misuse case
TOOL_CONTRACTS.md             # full contract for every tool
README.md
package.json, package-lock.json, tsconfig.json, .gitignore
```

## Design choices

- **Three focused tools** — one to read an order, one to list a customer's orders, one to cancel. A dedicated `cancel_order(order_id)` has only one possible outcome, so the model never has to choose a new status.
- **One error shape for everything** — schema validation, business rules and unexpected exceptions all return `isError: true` plus `{ code, message, next_step, retryable }`, so the model can branch on `code` and explain `next_step` instead of parsing plain-text messages.
- **Errors tell the model what to do next** — each failure carries a specific `next_step` (and `current_status` / `cancellable_statuses` when a cancellation is refused).
- **Safe retries with idempotency keys** — `cancel_order` stores successful results per key, replays them with `idempotent_replay: true`, and refuses key reuse across orders with `IDEMPOTENCY_KEY_CONFLICT`.
- **Bounded input and output** — `limit` is 1–50 (default 10) with a `truncated` flag, and long values echoed in errors are shortened so an oversized input cannot produce an oversized response.
- **Rules live in one place** — tool files only describe, validate and forward; business rules and the idempotency store are in `order-service.ts`.
- **Partial, case-insensitive customer match** — "rahul", "Rahul" and "Rahul Sharma" all find Rahul's orders; a minimum of 2 non-space characters avoids one-letter searches.

## Limits

- Data is in memory and resets when the server restarts (orders and idempotency records). There is no login by default; set `MCP_AUTH_TOKEN` for a static bearer token on the HTTP endpoint.
- There is no per-user identity or ownership model, so "another user's order" authorization is not modelled.
- There is no inventory/stock model and no external service/database, so zero-stock and timeout cases do not apply; unexpected exceptions are still returned as `INTERNAL_ERROR`.
- The HTTP server listens on `127.0.0.1` only and accepts localhost plus the hostname in `TUNNEL_HOST`.
- `list_orders_by_customer` returns at most `limit` orders (max 50) and sets `truncated: true` when more match. There is no pagination.
- A cancelled order cannot be restored.

## More details

- [`TOOL_CONTRACTS.md`](./TOOL_CONTRACTS.md) — full descriptions, schemas and examples for each tool
- [`MISUSE_TEST_LOG.md`](./MISUSE_TEST_LOG.md) and [`misuse.log`](./misuse.log) — misuse test table and raw run
- [`tests.log`](./tests.log) — smoke test output
