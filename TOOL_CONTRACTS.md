# Tool Contracts — Order Management MCP Server

This file is the human-readable contract for each of the three tools. The same text is what
an MCP client receives from `tools/list` (name, description, JSON Schema derived from Zod) and
from `tools/call` (the result envelope).

Tools: `get_order`, `list_orders_by_customer`, `cancel_order`.

## Common rules for all tools

- Input objects are **strict**: unknown properties are rejected (`additionalProperties: false`).
- Every failure uses the same envelope, whether it came from schema validation, a business rule
  or an unexpected exception:
  ```json
  { "ok": false, "error": { "code": "...", "message": "...", "next_step": "...", "retryable": false } }
  ```
  The MCP result always has `isError: true` and one `text` content block containing that JSON.
- Fields:
  - `code` — stable machine-readable identifier (table below).
  - `message` — what went wrong, safe to show to the user. Long echoed inputs are shortened
    (e.g. a 10,000-character ID becomes `XXXX... (10000 chars)`).
  - `next_step` — what the model should do now.
  - `retryable` — `true` only for `INTERNAL_ERROR`; `false` for every misuse or business-rule error.
- `ORDER_NOT_CANCELLABLE` additionally includes `current_status` and
  `cancellable_statuses` (`["pending", "processing"]`). No other error includes them.
- Success: `isError` is `false` and the payload is `{ "ok": true, ... }`.
- Schema validation happens before the handler runs. The SDK's default plain-text
  `Input validation error: ...` is converted by `src/server.ts` into a structured
  `INVALID_INPUT` error, so missing fields, wrong types, extra fields, a `customer` shorter
  than 2 characters and an out-of-range `limit` all come back as the JSON envelope above.
- Order IDs are matched after `trim().toUpperCase()`, so `" ord-1005 "` is treated as `ORD-1005`.
  A valid ID matches `^ORD-\d{4}$`.
- Unexpected exceptions are caught per handler and returned as `INTERNAL_ERROR` with a generic
  message (no stack trace leaves the server); details are logged to stderr only.

Order status values: `pending | processing | shipped | delivered | cancelled`.

### Error codes

| Code | Layer | Meaning |
|---|---|---|
| `INVALID_INPUT` | schema (before handler, wrapped) or service | Missing required field, wrong type, unknown extra key, `customer` shorter than 2 characters, `limit` outside 1–50 or not an integer, empty/whitespace-only `idempotency_key` |
| `INVALID_ORDER_ID` | service | ID does not match `ORD-` + four digits |
| `ORDER_NOT_FOUND` | service | ID is well-formed but no such order exists |
| `INVALID_CUSTOMER` | service | `customer` has fewer than 2 non-whitespace characters after trimming (e.g. `"   "`) |
| `INVALID_LIMIT` | service | `limit` outside 1–50 or not an integer (only reachable when calling the service directly) |
| `ORDER_NOT_CANCELLABLE` | service | Order is `shipped`, `delivered` or already `cancelled`; includes `current_status` and `cancellable_statuses` |
| `IDEMPOTENCY_KEY_CONFLICT` | service | The same `idempotency_key` was already used to cancel a different order |
| `INTERNAL_ERROR` | handler wrapper | Unexpected exception; generic message, `retryable: true` |

---

## Tool 1 — `get_order`

| Field | Value |
|---|---|
| Name | `get_order` |
| Title | `Get order` |
| Annotations | `readOnlyHint: true`, `idempotentHint: true` |
| Purpose | Read one order in full |
| Side effects | None |

### Description (exactly as advertised in `tools/list`)

> Get one order's full details (customer, product, quantity, total and current status) by its unique order ID. Use this when the user gives an order ID such as ORD-1001 and wants to see, confirm or check that order's details or status. Do not use this to find a customer's orders (use list_orders_by_customer) and do not use it to cancel an order (use cancel_order). Input: order_id, a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored. Returns on success: { ok: true, order: { order_id, customer, product, quantity, status, total } }. Returns on failure (isError: true): { ok: false, error: { code, message, next_step, retryable } } where code is INVALID_ORDER_ID or ORDER_NOT_FOUND; a missing order_id, a wrong type or an unknown extra field is rejected with code INVALID_INPUT.

### Input schema

| Field | Type | Required | Constraints / notes |
|---|---|---|---|
| `order_id` | string | yes | "Order ID in the form ORD-1234, for example ORD-1001." Format is checked in the service so a bad ID returns `INVALID_ORDER_ID`, not a generic `INVALID_INPUT`. |

### Success response

```json
{
  "ok": true,
  "order": {
    "order_id": "ORD-1001",
    "customer": "Rahul",
    "product": "Laptop",
    "quantity": 1,
    "status": "shipped",
    "total": 55000
  }
}
```

The order object is a copy; changing it cannot modify the stored order.

### Error responses

`ORDER_NOT_FOUND` — `{ "order_id": "ORD-9999" }`:

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_FOUND",
    "message": "No order found with ID ORD-9999.",
    "next_step": "Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.",
    "retryable": false
  }
}
```

`INVALID_ORDER_ID` — `{ "order_id": "123" }`:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_ORDER_ID",
    "message": "Order ID \"123\" is not valid.",
    "next_step": "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.",
    "retryable": false
  }
}
```

Oversized input — `{ "order_id": "XXXX…" }` (10,000 characters) returns `INVALID_ORDER_ID` with the
echo shortened:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_ORDER_ID",
    "message": "Order ID \"XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX... (10000 chars)\" is not valid.",
    "next_step": "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.",
    "retryable": false
  }
}
```

Schema rejections — now structured JSON with `isError: true` and `code: "INVALID_INPUT"`:

| Input | `message` (prefix: `Invalid arguments for get_order: `) | `next_step` |
|---|---|---|
| `{}` | `order_id: Invalid input: expected string, received undefined` | Call `get_order` again with `order_id` as a string in the form `ORD-1234`, for example `ORD-1001`. |
| `{ "order_id": 1001 }` | `order_id: Invalid input: expected string, received number` | same as above |
| `{ "order_id": "ORD-1001", "debug": true }` | `Unrecognized key: "debug"` | same as above |

### Examples

| Call | Result |
|---|---|
| `{ "order_id": "ORD-1001" }` | success, status `shipped` |
| `{ "order_id": " ord-1005 " }` | success, `ORD-1005`, status `pending` |
| `{ "order_id": "ORD-9999" }` | `ORDER_NOT_FOUND` |
| `{ "order_id": "123" }` | `INVALID_ORDER_ID` |
| `{}` | `INVALID_INPUT` (structured, not plain text) |

---

## Tool 2 — `list_orders_by_customer`

| Field | Value |
|---|---|
| Name | `list_orders_by_customer` |
| Title | `List orders by customer` |
| Annotations | `readOnlyHint: true`, `idempotentHint: true` |
| Purpose | Read a customer's orders by name, with bounded output |
| Side effects | None |

### Description (exactly as advertised in `tools/list`)

> List the orders belonging to a customer, matched by customer name (case-insensitive, partial name allowed), with a bounded page size. Use this when the user names a customer and wants to see that customer's orders, or does not know an order ID and needs to find one from the customer's name. Do not use this when the user already has an order ID (use get_order) and do not use it to cancel an order (use cancel_order). Inputs: customer (required) the customer's name or part of it, at least 2 characters, for example Rahul or Ra; limit (optional) a whole number from 1 to 50, default 10, the maximum number of orders returned. Returns on success: { ok: true, customer, orders: [...], count, total_matching, truncated }; no matching customer is still a success with orders: [] and count 0. Returns on failure (isError: true): { ok: false, error: { code, message, next_step, retryable } } where code is INVALID_CUSTOMER, INVALID_LIMIT or INVALID_INPUT (a missing customer, a wrong type, an unknown extra field, a customer shorter than 2 characters or a limit outside 1-50).

### Input schema

Derived JSON Schema (shown in `tools/list`):

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "customer": {
      "type": "string",
      "minLength": 2,
      "description": "Customer name or part of it, at least 2 characters, for example Rahul or Ra. Matching ignores case and surrounding spaces."
    },
    "limit": {
      "default": 10,
      "description": "Maximum number of orders to return, a whole number from 1 to 50. Defaults to 10.",
      "type": "integer",
      "minimum": 1,
      "maximum": 50
    }
  },
  "required": ["customer"],
  "additionalProperties": false
}
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| `customer` | string | yes | At least 2 characters (schema); after trimming, at least 2 non-whitespace characters (service), otherwise `INVALID_CUSTOMER`; matching ignores case |
| `limit` | integer | no | 1–50 inclusive, default 10 |

Matching rule: the query is trimmed, inner runs of spaces are collapsed, and lower-cased; an
order matches when `order.customer.toLowerCase()` **contains** that query. Example: `Ra` matches
Rahul, Raj and Vikram; `rahul` matches Rahul. The response echoes the trimmed `customer` as
the caller wrote it (case preserved).

### Success response

Fields: `customer` (trimmed input), `orders` (array of order objects, each a copy), `count`
(returned this call), `total_matching` (matched before `limit`), `truncated`
(`total_matching > count`).

`{ "customer": "ra", "limit": 2 }` (initial data):

```json
{
  "ok": true,
  "customer": "ra",
  "orders": [
    { "order_id": "ORD-1001", "customer": "Rahul", "product": "Laptop", "quantity": 1, "status": "shipped", "total": 55000 },
    { "order_id": "ORD-1005", "customer": "Raj", "product": "Keyboard", "quantity": 1, "status": "pending", "total": 2500 }
  ],
  "count": 2,
  "total_matching": 3,
  "truncated": true
}
```

`{ "customer": "Ra" }`: 3 orders — ORD-1001 (Rahul), ORD-1005 (Raj), ORD-1007 (Vikram);
`count: 3`, `total_matching: 3`, `truncated: false`.

No match — success, not an error:

```json
{ "ok": true, "customer": "Virat", "orders": [], "count": 0, "total_matching": 0, "truncated": false }
```

### Error responses

`INVALID_CUSTOMER` — `{ "customer": "   " }` (passes `minLength: 2` as three spaces, then the
service trims it to nothing):

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_CUSTOMER",
    "message": "Customer name \"   \" is too short to search with.",
    "next_step": "Ask the user for the customer's name (at least 2 characters) and call list_orders_by_customer again.",
    "retryable": false
  }
}
```

Schema rejections — `isError: true`, `code: "INVALID_INPUT"`:

| Input | `message` (prefix: `Invalid arguments for list_orders_by_customer: `) |
|---|---|
| `{ "customer": "a" }` | `customer: Too small: expected string to have >=2 characters` |
| `{}` | `customer: Invalid input: expected string, received undefined` |
| `{ "customer": 123 }` | `customer: Invalid input: expected string, received number` |
| `{ "customer": "Rahul", "limit": 0 }` | `limit: Too small: expected number to be >=1` |
| `{ "customer": "Rahul", "limit": 51 }` | `limit: Too big: expected number to be <=50` |
| `{ "customer": "Rahul", "limit": 2.5 }` | `limit: Invalid input: expected int, received number` |
| `{ "customer": "Rahul", "limit": "2" }` | `limit: Invalid input: expected number, received string` |
| `{ "customer": "Rahul", "status": "pending" }` | `Unrecognized key: "status"` (there is no status filter) |

Every one of them has `next_step`: "Call list_orders_by_customer again with customer (a string
of at least 2 characters) and an optional whole-number limit from 1 to 50." and `retryable: false`.

### Examples

| Call | Result |
|---|---|
| `{ "customer": "Rahul" }` | ORD-1001 only; `count: 1`, `truncated: false` |
| `{ "customer": "  rAhUl " }` | ORD-1001 only (case and spaces ignored) |
| `{ "customer": "Ra" }` | ORD-1001, ORD-1005, ORD-1007 |
| `{ "customer": "ra", "limit": 2 }` | ORD-1001, ORD-1005; `total_matching: 3`, `truncated: true` |
| `{ "customer": "Virat" }` | success with `orders: []` |

---

## Tool 3 — `cancel_order`

| Field | Value |
|---|---|
| Name | `cancel_order` |
| Title | `Cancel order` |
| Annotations | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true` |
| Purpose | Cancel a `pending` or `processing` order, optionally with an idempotency key for safe retries |
| Side effects | Changes `status` of one order to `cancelled` in memory for the lifetime of the server process; cannot be undone |

### Description (exactly as advertised in `tools/list`)

> Cancel an existing order by moving its status to cancelled; only pending or processing orders can be cancelled. Use this when the user explicitly asks to cancel an order and gives its order ID (for example ORD-1002); call get_order first if you are unsure of the order's ID or current status. Do not use this to read an order (use get_order), to find a customer's orders (use list_orders_by_customer), or to make any change other than cancelling - shipped, delivered and already cancelled orders cannot be cancelled and cancellation cannot be undone. Inputs: order_id (required) a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored. idempotency_key (optional) a string of 1-200 characters (not only whitespace) for safe retries: repeat the same order_id with the same key to get the original success result back without cancelling twice, while reusing the key for a different order is refused. Returns on success: { ok: true, order_id, previous_status, new_status: "cancelled", order } plus idempotent_replay: true when the call replayed a stored idempotency_key result. Returns on failure (isError: true): { ok: false, error: { code, message, next_step, retryable, current_status?, cancellable_statuses? } } where code is INVALID_ORDER_ID, ORDER_NOT_FOUND, ORDER_NOT_CANCELLABLE, IDEMPOTENCY_KEY_CONFLICT or INVALID_INPUT; a non-cancellable order is left unchanged and the error states its current_status.

### Input schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string",
      "description": "Order ID of the order to cancel, in the form ORD-1234, for example ORD-1002."
    },
    "idempotency_key": {
      "description": "Optional key for safe retries (1-200 characters, not only whitespace). Repeating the same order_id with the same key returns the original result without cancelling twice.",
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    }
  },
  "required": ["order_id"],
  "additionalProperties": false
}
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| `order_id` | string | yes | Form `ORD-1234`; format checked in the service → `INVALID_ORDER_ID` |
| `idempotency_key` | string | no | 1–200 characters after trimming, not only whitespace. Empty key → schema `INVALID_INPUT`; `"   "` → service `INVALID_INPUT` |

There is no `new_status` field — this tool only cancels.

### Success response

`{ "order_id": "ORD-1002" }` (initial data: ORD-1002 is `pending`):

```json
{
  "ok": true,
  "order_id": "ORD-1002",
  "previous_status": "pending",
  "new_status": "cancelled",
  "order": {
    "order_id": "ORD-1002",
    "customer": "Amit",
    "product": "Mobile",
    "quantity": 1,
    "status": "cancelled",
    "total": 18000
  }
}
```

Persistence: a later `get_order` for `ORD-1002` returns `status: "cancelled"`, and
`list_orders_by_customer { "customer": "Amit" }` shows ORD-1002 as `cancelled`. A refused
cancellation changes nothing.

### Idempotency (`idempotency_key`)

1. First call with a key, e.g. `{ "order_id": "ORD-1002", "idempotency_key": "misuse-cancel-1002" }`:
   cancels the order and stores the successful result under that key. Response as above, with no
   `idempotent_replay` field.
2. Duplicate call with the same key and the same order: returns the stored original result,
   with `"idempotent_replay": true`, and changes nothing:

   ```json
   {
     "ok": true,
     "order_id": "ORD-1002",
     "previous_status": "pending",
     "new_status": "cancelled",
     "order": {
       "order_id": "ORD-1002",
       "customer": "Amit",
       "product": "Mobile",
       "quantity": 1,
       "status": "cancelled",
       "total": 18000
     },
     "idempotent_replay": true
   }
   ```
3. Same key, different order → `IDEMPOTENCY_KEY_CONFLICT` (see below), nothing changed.
4. Same order, a new key (or no key) after it is already cancelled → `ORDER_NOT_CANCELLABLE`.
5. Only successful cancellations are stored. A refused or invalid attempt changed nothing, so
   repeating it is simply evaluated again.
6. Keys are case-sensitive and trimmed of surrounding whitespace; the store is in memory and
   resets when the server restarts.

### Error responses

`ORDER_NOT_CANCELLABLE` — `{ "order_id": "ORD-1001" }` (ORD-1001 is `shipped`):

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

`ORDER_NOT_CANCELLABLE` — `{ "order_id": "ORD-1002" }` a second time (already `cancelled`):

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_CANCELLABLE",
    "message": "Order ORD-1002 is already cancelled. No change was made.",
    "next_step": "Do not retry; tell the user the order is already cancelled.",
    "retryable": false,
    "current_status": "cancelled",
    "cancellable_statuses": ["pending", "processing"]
  }
}
```

`delivered` orders behave like `shipped`: `ORDER_NOT_CANCELLABLE` with
`current_status: "delivered"` and the same `cancellable_statuses`.

`IDEMPOTENCY_KEY_CONFLICT` — `{ "order_id": "ORD-1004", "idempotency_key": "misuse-cancel-1002" }`
after that key already cancelled ORD-1002:

```json
{
  "ok": false,
  "error": {
    "code": "IDEMPOTENCY_KEY_CONFLICT",
    "message": "Idempotency key \"misuse-cancel-1002\" was already used to cancel order ORD-1002; it cannot be reused for ORD-1004. No change was made.",
    "next_step": "Use the same order_id (ORD-1002) with this key to retrieve the original result, or use a new idempotency_key to cancel ORD-1004.",
    "retryable": false
  }
}
```

`ORDER_NOT_FOUND` — `{ "order_id": "ORD-9999" }`:

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_FOUND",
    "message": "No order found with ID ORD-9999.",
    "next_step": "Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.",
    "retryable": false
  }
}
```

`INVALID_ORDER_ID` — `{ "order_id": "123" }`:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_ORDER_ID",
    "message": "Order ID \"123\" is not valid.",
    "next_step": "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.",
    "retryable": false
  }
}
```

Schema rejections — `isError: true`, `code: "INVALID_INPUT"`:

| Input | `message` |
|---|---|
| `{}` | `Invalid arguments for cancel_order: order_id: Invalid input: expected string, received undefined` |
| `{ "order_id": 1006 }` | `Invalid arguments for cancel_order: order_id: Invalid input: expected string, received number` |
| `{ "order_id": "ORD-1006", "new_status": "cancelled" }` | `Invalid arguments for cancel_order: Unrecognized key: "new_status"` |
| `{ "order_id": "ORD-1006", "idempotency_key": "" }` | `Invalid arguments for cancel_order: idempotency_key: Too small: expected string to have >=1 characters` |

Schema `INVALID_INPUT` errors carry the same `next_step`: "Call cancel_order again with order_id
as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of
1-200 characters." and `retryable: false`.

Service-level key rejection — `{ "order_id": "ORD-1006", "idempotency_key": "   " }`:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_INPUT",
    "message": "idempotency_key must be 1-200 non-whitespace characters; received an empty value.",
    "next_step": "Pass a non-empty idempotency_key of at most 200 characters, or omit idempotency_key to cancel without idempotency protection.",
    "retryable": false
  }
}
```

### Can it be cancelled?

| Current status | Can `cancel_order` succeed? | Otherwise |
|---|---|---|
| `pending` | ✅ → `cancelled` | — |
| `processing` | ✅ → `cancelled` | — |
| `shipped` | ❌ | `ORDER_NOT_CANCELLABLE`, `current_status: "shipped"` |
| `delivered` | ❌ | `ORDER_NOT_CANCELLABLE`, `current_status: "delivered"` |
| `cancelled` | ❌ (unless replaying the original `idempotency_key`) | `ORDER_NOT_CANCELLABLE`, `current_status: "cancelled"`, message "already cancelled" |

### Examples (from the automated runs, in order)

| # | Call | Result |
|---|---|---|
| 1 | `ORD-1002` → cancel | success, `previous_status: "pending"`, `new_status: "cancelled"`; later `get_order` and `list_orders_by_customer "Amit"` show `cancelled` |
| 2 | `ORD-1002` → cancel again | `ORDER_NOT_CANCELLABLE`, `current_status: "cancelled"` |
| 3 | `ORD-1004` (`processing`) → cancel | success, `previous_status: "processing"` |
| 4 | `ORD-1001` (`shipped`) → cancel | `ORDER_NOT_CANCELLABLE`, `current_status: "shipped"`; order still `shipped` afterwards |
| 5 | `ORD-1003` (`delivered`) → cancel | `ORDER_NOT_CANCELLABLE`, `current_status: "delivered"` |
| 6 | `" ord-1005 "` (`pending`) → cancel | success, `order_id: "ORD-1005"` |
| 7 | `ORD-9999` → cancel | `ORDER_NOT_FOUND` |
| 8 | `"123"` → cancel | `INVALID_ORDER_ID` |
| 9 | `ORD-1002` + `idempotency_key: "misuse-cancel-1002"` | success, `pending → cancelled` (stored under the key) |
| 10 | same call again | same success payload plus `idempotent_replay: true`; order still `cancelled` |
| 11 | `ORD-1004` + the same key | `IDEMPOTENCY_KEY_CONFLICT`; ORD-1004 still `processing` |
| 12 | `ORD-1006` + `idempotency_key: "   "` | `INVALID_INPUT`; ORD-1006 still `shipped` |
| 13 | `ORD-1002` + a new key | `ORDER_NOT_CANCELLABLE`, `current_status: "cancelled"` |

---

## Service-level checks (rules the MCP schema already blocks)

These are tested by calling `src/services/order-service.ts` directly, since a tool call with
these inputs is rejected by Zod before reaching the service:

| Call | Result |
|---|---|
| `listOrdersByCustomer({ customer: "a" })` | `INVALID_CUSTOMER` |
| `listOrdersByCustomer({ customer: "Rahul", limit: 0 })` | `INVALID_LIMIT` |
| `listOrdersByCustomer({ customer: "Rahul" })` on an empty store | `{ ok: true, customer: "Rahul", orders: [], count: 0, total_matching: 0, truncated: false }` (success) |
| `cancelOrder("ORD-1007")`, then mutating the returned order | stored ORD-1007 stays `cancelled` (copies, not references) |
| `getOrder("ORD-1001")` twice, mutating the first result | stored status stays `shipped` (copies, not references) |

## Not applicable to this sample server

| Case from the reading list | Status | Why |
|---|---|---|
| Unauthorized — accessing another user's order | N/A | No login, user identity or ownership model exists in this sample server, so there is no "current user" to check an order against |
| Product with zero stock | N/A | Orders have no inventory or stock field and there is no product catalog |
| Service timeout | N/A | Everything is in memory and synchronous; there is no external service or database that can time out. Unexpected exceptions return `INTERNAL_ERROR` with `retryable: true` |
| Malformed raw JSON | Outside the tools | Invalid JSON-RPC is rejected by the MCP protocol/SDK before any tool runs |

See [`MISUSE_TEST_LOG.md`](./MISUSE_TEST_LOG.md) for the executed misuse cases, their exact inputs
and the returned JSON.
