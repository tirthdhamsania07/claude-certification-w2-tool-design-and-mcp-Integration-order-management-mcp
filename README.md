# Order Management MCP Server

A small **MCP (Model Context Protocol) server** for a sample order system. It has three tools and 8 fake orders kept in memory. No database, no API key and no Docker are needed.

Any MCP client can connect to it: the MCP Inspector, Claude Code, or claude.ai through a custom connector.

Built for **W2 – Day 11 (22 Dec 2026)** of the Claude certification track: *Tool Design and MCP Integration*.

## The three tools

| Tool | You give it | What it does |
|---|---|---|
| `get_order` | `order_id` | Returns one order's full details. Unknown ID → `ORDER_NOT_FOUND`. |
| `list_orders_by_customer` | `customer`, `limit` (optional) | Returns that customer's orders. Name matching ignores case and accepts part of a name, so `Rahul`, `rahul` and `Ra` all work. Returns 10 orders by default, at most 50. No match is a success with an empty list, not an error. |
| `cancel_order` | `order_id` | Cancels an order that is `pending` or `processing`. Shipped, delivered or already cancelled orders are refused and stay unchanged. |

Every tool has a clear description, a strict input schema (extra fields are rejected) and structured error messages. Full inputs, outputs and error samples are in [`TOOL_CONTRACTS.md`](./TOOL_CONTRACTS.md).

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
npm test          # 42 checks over stdio -> 42/42 passed
npm start         # stdio server; prints a banner and waits for a client (Ctrl+C stops it)
npm run typecheck # optional type check
```

`npm start` looks stuck after the banner. That is normal: it is waiting for a client to talk to it. The test output is saved in [`tests.log`](./tests.log).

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
| `list_orders_by_customer` | `{"customer":"Ra"}` | 3 orders: ORD-1001, ORD-1005, ORD-1007 |
| `cancel_order` | `{"order_id":"ORD-1002"}` | success, `pending` → `cancelled` |
| `cancel_order` | `{"order_id":"ORD-1001"}` | refused, `ORDER_NOT_CANCELLABLE` (already shipped) |

No browser? Use the command-line mode:

```bash
npx @modelcontextprotocol/inspector --cli npx tsx src/index.ts --method tools/list
```

On Windows, if a program cannot run `npx` directly, use `cmd /c npx tsx src/index.ts` as the command.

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
cd "D:\Claude Cerification\daily task\22 Dec 2026\claude-certification-w2-tool-design-and-mcp-Integration-order-management-mcp"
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

## Try it with Claude Code

```bash
claude mcp add order-management -- npx tsx src/index.ts
claude
```

Type `/mcp` — `order-management` should show as connected with the three tools. On Windows, if `npx` does not start, register it as `claude mcp add order-management -- cmd /c npx tsx src/index.ts`. To use the public URL instead: `claude mcp add --transport http order-management https://<your-host>/mcp`.

## When something goes wrong

- **Bad input** (missing field, wrong type, extra field, `customer` shorter than 2 characters, `limit` outside 1–50) is rejected before the tool runs. The model sees `isError: true` with a message like `Input validation error: Invalid arguments for tool get_order: order_id: ...`.
- **Business errors** come back as `isError: true` with a JSON message:

  ```json
  { "ok": false, "error": { "code": "ORDER_NOT_CANCELLABLE", "retriable": false,
    "message": "Order ORD-1001 is shipped and can no longer be cancelled. No change was made.",
    "suggested_action": "Do not retry this cancellation. Tell the user the order is already shipped and only pending or processing orders can be cancelled.",
    "current_status": "shipped", "cancellable_statuses": ["pending", "processing"] } }
  ```

- **Error codes:** `INVALID_ORDER_ID`, `ORDER_NOT_FOUND`, `INVALID_CUSTOMER`, `INVALID_LIMIT`, `ORDER_NOT_CANCELLABLE`, `INTERNAL_ERROR` (unexpected crash → safe message, `retriable: true`).
- **No orders found for a customer** is not an error: you get `ok: true` with `orders: []`.
- **Opening `/mcp` in a browser** shows `"Method not allowed."` — that is expected. A browser sends a GET request, while MCP uses POST. Test with the Inspector CLI or in chat instead.

## Project files

```
src/
├── index.ts                  # stdio entry point (local clients)
├── http.ts                   # HTTP entry point for claude.ai (Express + ngrok)
├── server.ts                 # creates the server and registers the 3 tools
├── types/order.ts            # order shape, statuses, cancellable statuses, error types
├── data/orders.ts            # 8 sample orders in memory
├── services/order-service.ts # the rules: getOrder, listOrdersByCustomer, cancelOrder
└── tools/                    # one file per tool: description, schema, handler
tests/smoke.ts                # 42 checks against the real server over stdio
tests.log                     # real test output + Inspector CLI checks
TOOL_CONTRACTS.md             # full contract for every tool
README.md
package.json, package-lock.json, tsconfig.json, .gitignore
```

## Design choices

- **Three focused tools** — one to read an order, one to list a customer's orders, one to cancel. A dedicated `cancel_order(order_id)` has only one possible outcome, so the model never has to choose a new status.
- **Partial, case-insensitive customer match** — "rahul", "Rahul" and "Rahul Sharma" all find Rahul's orders; a minimum of 2 non-space characters avoids one-letter searches.
- **Bounded `limit` (1–50, default 10) with a `truncated` flag** — one call cannot flood the model's context.
- **Errors tell the model what to do next** — every error has a code, a plain message and a suggested action (plus the current status when a cancellation is refused).
- **Rules live in one place** — tool files only describe, validate and forward; the business rules are in `order-service.ts`.

## Limits

- Data is in memory and resets when the server restarts. There is no login by default; set `MCP_AUTH_TOKEN` for a static bearer token on the HTTP endpoint.
- The HTTP server listens on `127.0.0.1` only and accepts localhost plus the hostname in `TUNNEL_HOST`.
- `list_orders_by_customer` returns at most `limit` orders (max 50) and sets `truncated: true` when more match. There is no pagination.
- A cancelled order cannot be restored.

## More details

- [`TOOL_CONTRACTS.md`](./TOOL_CONTRACTS.md) — full descriptions, schemas and examples for each tool
- [`tests.log`](./tests.log) — real test and Inspector output
- MCP docs: <https://modelcontextprotocol.io> · TypeScript SDK v2: <https://github.com/modelcontextprotocol/typescript-sdk> · Inspector: <https://github.com/modelcontextprotocol/inspector>
