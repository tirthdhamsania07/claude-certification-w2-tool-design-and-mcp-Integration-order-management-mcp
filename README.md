# Order Management MCP Server

A small **Model Context Protocol (MCP) server** that lets an AI client (Claude Code, MCP Inspector, or any MCP host) read and cancel orders in a sample Order Management System.

Built for **W2 – Day 11 (22 Dec 2026)** of the Claude certification track: *Tool Design and MCP Integration*.

## Tools

| Tool | Input | What it does | Errors (`isError: true`) |
|---|---|---|---|
| `get_order` | `order_id` | Full details of one order (customer, product, quantity, total, status) | `ORDER_NOT_FOUND`, `INVALID_ORDER_ID` |
| `list_orders_by_customer` | `customer`, `limit?` | Lists a customer's orders. Name match is case-insensitive and partial (`Ra` → Rahul, Raj, Vikram). `limit` 1–50, default 10. No match is a success with `orders: []` | `INVALID_CUSTOMER`, `INVALID_LIMIT` |
| `cancel_order` | `order_id` | Cancels a `pending` or `processing` order (status → `cancelled`, kept in memory). `shipped`, `delivered` and already `cancelled` orders are refused | `ORDER_NOT_CANCELLABLE` (+ `current_status`, `cancellable_statuses`), `ORDER_NOT_FOUND`, `INVALID_ORDER_ID` |

Full descriptions, JSON schemas, sample outputs and every error shape are in **[`TOOL_CONTRACTS.md`](./TOOL_CONTRACTS.md)**.

## How it works

```
Claude / Inspector ──► MCP client ──► stdio ──► src/index.ts ──► src/server.ts
                                                      │
                            ┌─────────────────────────┴──────────────────────────┐
                            ▼                                                    ▼
                 src/tools/*.ts (description, Zod schema, handler)   →   src/services/order-service.ts (rules)
                                                                          →   src/data/orders.ts (8 sample orders)
```

- The client launches the server as a child process and talks JSON-RPC over stdin/stdout; logs go to stderr only.
- The model only sees each tool's name, description and input schema — it never runs code itself.
- Input schemas are Zod **strict objects**: bad arguments are rejected before the handler runs.
- Business failures return MCP `isError: true` with `{ ok: false, error: { code, retriable, message, suggested_action, ... } }`.
- No API key, database or Docker is needed; data lives in memory and resets when the server restarts.

## Tech stack

Node.js 20+ (developed on Node 24) · TypeScript 5.9 (`strict`) · `tsx` · Zod v4 · `@modelcontextprotocol/server` **v2.6.0** (official TypeScript SDK v2, 2026-07-28 spec) · `@modelcontextprotocol/client` v2.6.0 for the tests.

> The older v1 package `@modelcontextprotocol/sdk` is not used. TypeScript is pinned to 5.9 because TS 7.1 could not type-check `registerTool` with Zod 4.6.

## Getting started

```bash
npm install
npm start            # or: npx tsx src/index.ts  -> prints a banner on stderr, then waits for a client
npm run typecheck    # tsc --noEmit
npm test             # spawns the real server over stdio -> 42/42 checks passed
```

Running `npm start` in a terminal and seeing it "hang" is correct: a stdio server waits for a client on stdin (`Ctrl+C` stops it). Test output and Inspector CLI calls are saved in [`tests.log`](./tests.log).

### Test with MCP Inspector

The Inspector starts the server itself — do not run `npm start` first.

```bash
npx @modelcontextprotocol/inspector npx tsx src/index.ts
```

Click **Connect** → **Tools** tab → pick a tool → enter arguments → **Run**.

| Tool | Arguments | Expected |
|---|---|---|
| `get_order` | `{"order_id":"ORD-1001"}` | success, `shipped`, Rahul |
| `get_order` | `{"order_id":"ORD-9999"}` | `ORDER_NOT_FOUND` |
| `list_orders_by_customer` | `{"customer":"Ra"}` | 3 orders: ORD-1001, ORD-1005, ORD-1007 |
| `cancel_order` | `{"order_id":"ORD-1002"}` | success, `pending` → `cancelled` |
| `cancel_order` | `{"order_id":"ORD-1001"}` | `ORDER_NOT_CANCELLABLE`, `current_status: "shipped"` |

CLI mode (no browser):

```bash
npx @modelcontextprotocol/inspector --cli npx tsx src/index.ts --method tools/list
npx @modelcontextprotocol/inspector --cli npx tsx src/index.ts --method tools/call --tool-name get_order --tool-arg order_id=ORD-1001
```

> On Windows, if a host cannot launch `npx` directly, use `cmd /c npx tsx src/index.ts` as the command.

### Connect to Claude Code

```bash
claude mcp add order-management -- npx tsx src/index.ts
claude
```

`/mcp` shows `order-management` connected with the three tools. Try: "Show me order ORD-1001" · "List orders for Ra" · "Cancel order ORD-1002" · "Cancel order ORD-1001" (should be refused).

## Error handling

| Layer | When | What the model sees |
|---|---|---|
| Input schema (Zod, enforced by the SDK) | Before the handler | `isError: true`, text `Input validation error: Invalid arguments for tool <name>: <field>: <reason>` — covers missing fields, wrong types, unknown keys, `customer` shorter than 2 chars, `limit` outside 1–50 |
| Business rules (service) | Inside the handler | `isError: true` + JSON `{ ok: false, error: { code, retriable, message, suggested_action, current_status?, cancellable_statuses? } }` |

Codes: `INVALID_ORDER_ID`, `ORDER_NOT_FOUND`, `INVALID_CUSTOMER`, `INVALID_LIMIT`, `ORDER_NOT_CANCELLABLE`, `INTERNAL_ERROR` (unexpected exception → safe message, `retriable: true`). `retriable` is `false` for every business error.

## Project structure

```
order-management-mcp/
├── src/
│   ├── index.ts                       # stdio entry point (serveStdio)
│   ├── server.ts                      # createServer(): registers the 3 tools
│   ├── types/order.ts                 # Order, statuses, CANCELLABLE_STATUSES, error types
│   ├── data/orders.ts                 # 8 in-memory sample orders
│   ├── services/order-service.ts      # getOrder, listOrdersByCustomer, cancelOrder
│   └── tools/                         # one file per tool + tool-utils.ts (result wrapper)
├── tests/smoke.ts                     # 42 checks over real stdio
├── tests.log                          # real test output + Inspector CLI checks
├── TOOL_CONTRACTS.md                  # full contract for every tool
├── README.md
├── package.json, package-lock.json, tsconfig.json, .gitignore
```

## Design decisions

- **Three focused tools** (`get_order`, `list_orders_by_customer`, `cancel_order`) map to three user intents; a dedicated `cancel_order(order_id)` has one legal outcome, so the model never has to pick a target status.
- **Partial, case-insensitive customer match** works for "rahul", "Rahul" and "Rahul Sharma" against first-name sample data; a minimum of 2 non-space characters avoids one-letter searches.
- **Bounded `limit` (1–50, default 10) with `truncated`** keeps tool output from flooding the model's context.
- **Errors are data**: `code`, `message`, `suggested_action`, plus `current_status` / `cancellable_statuses` for refused cancellations, so the model can explain the problem instead of retrying blindly. An empty customer result is a success, not an error.
- **Separation of concerns**: tool files only describe, validate and forward; rules live in `order-service.ts`.

## Limitations

- Data is in memory and resets when the server restarts; no auth or per-user permissions.
- Stdio transport only (the same `createServer()` factory could be served over Streamable HTTP later).
- `list_orders_by_customer` returns at most `limit` orders (max 50) and sets `truncated: true` when more match; there is no pagination cursor.
- A cancelled order cannot be restored.

## References

- MCP documentation: <https://modelcontextprotocol.io>
- TypeScript SDK v2: <https://github.com/modelcontextprotocol/typescript-sdk> · <https://ts.sdk.modelcontextprotocol.io/v2/>
- MCP Inspector: <https://github.com/modelcontextprotocol/inspector>
