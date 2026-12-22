# Tool Contracts — Order Management MCP Server

This file is the human-readable contract for each of the three tools. The same text is what
an MCP client receives from `tools/list` (name, description, JSON Schema derived from Zod) and
from `tools/call` (the result envelope).

Tools: `get_order`, `list_orders_by_customer`, `cancel_order`.

Common rules for **all** tools:

- Input objects are **strict**: unknown properties are rejected (`additionalProperties: false`).
- Invalid arguments are rejected by the SDK **before** the handler runs, with `isError: true` and
  the text `Input validation error: Invalid arguments for tool <name>: <field>: <reason>`.
- Every handler returns exactly one `text` content block containing JSON.
- Success: `isError` is `false` (or absent) and the payload is `{ "ok": true, ... }`.
- Failure: `isError` is `true` and the payload is
  `{ "ok": false, "error": { "code", "retriable", "message", "suggested_action" } }`.
  `ORDER_NOT_CANCELLABLE` additionally includes `"current_status"` and
  `"cancellable_statuses"` (`["pending", "processing"]`).
- `retriable` is `false` for every business error (retrying the same call cannot succeed);
  it is `true` only for `INTERNAL_ERROR`.
- Order IDs are matched after `trim().toUpperCase()`, so `" ord-1005 "` is treated as `ORD-1005`.
  A valid ID matches `^ORD-\d{4}$`.
- Unexpected exceptions are caught per handler and returned as `INTERNAL_ERROR` with a generic
  message (no stack trace leaves the server); details are logged to stderr only.

Order status values: `pending | processing | shipped | delivered | cancelled`.

Error codes:

| Code | Layer | Meaning |
|---|---|---|
| *(schema text)* | schema (before handler) | Missing field, wrong type, unknown key, `customer` shorter than 2 characters, `limit` outside 1–50 or not an integer |
| `INVALID_ORDER_ID` | service | ID does not match `ORD-` + four digits |
| `ORDER_NOT_FOUND` | service | ID is well-formed but no such order exists |
| `INVALID_CUSTOMER` | service | `customer` has fewer than 2 non-whitespace characters after trimming (only reachable when calling the service directly) |
| `INVALID_LIMIT` | service | `limit` outside 1–50 or not an integer (only reachable when calling the service directly) |
| `ORDER_NOT_CANCELLABLE` | service | Order is `shipped`, `delivered` or already `cancelled`; includes `current_status` and `cancellable_statuses` |
| `INTERNAL_ERROR` | handler wrapper | Unexpected exception; safe generic message, `retriable: true` |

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

> Get one order's full details (customer, product, quantity, total and current status) by its unique order ID. Use this when the user gives an order ID such as ORD-1001 and wants to see, confirm or check that order's details or status. Do not use this to find a customer's orders (use list_orders_by_customer) and do not use it to cancel an order (use cancel_order). Input: order_id, a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored. Returns on success: { ok: true, order: { order_id, customer, product, quantity, status, total } }. Returns on failure (isError: true): { ok: false, error: { code, retriable, message, suggested_action } } where code is INVALID_ORDER_ID or ORDER_NOT_FOUND.

### Input schema

| Field | Type | Required | Constraints / notes |
|---|---|---|---|
| `order_id` | string | yes | "Order ID in the form ORD-1234, for example ORD-1001." Format is checked in the service so a bad ID returns `INVALID_ORDER_ID`, not a generic schema error. |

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
    "retriable": false,
    "message": "No order found with ID ORD-9999.",
    "suggested_action": "Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders."
  }
}
```

`INVALID_ORDER_ID` — `{ "order_id": "123" }`:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_ORDER_ID",
    "retriable": false,
    "message": "Order ID \"123\" is not valid.",
    "suggested_action": "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID."
  }
}
```

Schema rejections (no JSON payload, `isError: true`):

| Input | Text |
|---|---|
| `{}` | `Input validation error: Invalid arguments for tool get_order: order_id: Invalid input: expected string, received undefined` |
| `{ "order_id": 1001 }` | `Input validation error: Invalid arguments for tool get_order: order_id: Invalid input: expected string, received number` |
| `{ "order_id": "ORD-1001", "debug": true }` | `Input validation error: Invalid arguments for tool get_order: Unrecognized key: "debug"` |

### Examples

| Call | Result |
|---|---|
| `{ "order_id": "ORD-1001" }` | success, status `shipped` |
| `{ "order_id": " ord-1005 " }` | success, `ORD-1005`, status `pending` |
| `{ "order_id": "ORD-9999" }` | `ORDER_NOT_FOUND` |
| `{ "order_id": "123" }` | `INVALID_ORDER_ID` |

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

> List the orders belonging to a customer, matched by customer name (case-insensitive, partial name allowed), with a bounded page size. Use this when the user names a customer and wants to see that customer's orders, or does not know an order ID and needs to find one from the customer's name. Do not use this when the user already has an order ID (use get_order) and do not use it to cancel an order (use cancel_order). Inputs: customer (required) the customer's name or part of it, at least 2 characters, for example Rahul or Ra; limit (optional) a whole number from 1 to 50, default 10, the maximum number of orders returned. Returns on success: { ok: true, customer, orders: [...], count, total_matching, truncated }; no matching customer is still a success with orders: [] and count 0. Returns on failure (isError: true): { ok: false, error: { code, retriable, message, suggested_action } } where code is INVALID_CUSTOMER or INVALID_LIMIT; a customer shorter than 2 characters, a missing customer, an unknown extra field or a limit outside 1-50 is rejected by input validation before the tool runs.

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
| `customer` | string | yes | At least 2 characters (schema); after trimming and collapsing spaces, at least 2 non-whitespace characters (service); matching ignores case |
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
    "retriable": false,
    "message": "Customer name \"   \" is too short to search with.",
    "suggested_action": "Ask the user for the customer's name (at least 2 characters) and call list_orders_by_customer again."
  }
}
```

Schema rejections (`isError: true`, plain text; all start with
`Input validation error: Invalid arguments for tool list_orders_by_customer: `):

| Input | Reason text |
|---|---|
| `{ "customer": "a" }` | `customer: Too small: expected string to have >=2 characters` |
| `{}` | `customer: Invalid input: expected string, received undefined` |
| `{ "customer": 123 }` | `customer: Invalid input: expected string, received number` |
| `{ "customer": "Rahul", "limit": 0 }` | `limit: Too small: expected number to be >=1` |
| `{ "customer": "Rahul", "limit": 51 }` | `limit: Too big: expected number to be <=50` |
| `{ "customer": "Rahul", "limit": 2.5 }` | `limit: Invalid input: expected int, received number` |
| `{ "customer": "Rahul", "limit": "2" }` | `limit: Invalid input: expected number, received string` |
| `{ "customer": "Rahul", "status": "pending" }` | `Unrecognized key: "status"` (there is no status filter) |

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
| Annotations | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: false` |
| Purpose | Cancel a `pending` or `processing` order |
| Side effects | Changes `status` of one order to `cancelled` in memory for the lifetime of the server process; cannot be undone |

### Description (exactly as advertised in `tools/list`)

> Cancel an existing order by moving its status to cancelled; only pending or processing orders can be cancelled. Use this when the user explicitly asks to cancel an order and gives its order ID (for example ORD-1002); call get_order first if you are unsure of the order's ID or current status. Do not use this to read an order (use get_order), to find a customer's orders (use list_orders_by_customer), or to make any change other than cancelling - shipped, delivered and already cancelled orders cannot be cancelled and cancellation cannot be undone. Input: order_id, a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored. Returns on success: { ok: true, order_id, previous_status, new_status: "cancelled", order }. Returns on failure (isError: true): { ok: false, error: { code, retriable, message, suggested_action, current_status?, cancellable_statuses? } } where code is INVALID_ORDER_ID, ORDER_NOT_FOUND or ORDER_NOT_CANCELLABLE; a non-cancellable order is left unchanged and the error states its current_status.

### Input schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
    "order_id": {
      "type": "string",
      "description": "Order ID of the order to cancel, in the form ORD-1234, for example ORD-1002."
    }
  },
  "required": ["order_id"],
  "additionalProperties": false
}
```

| Field | Type | Required | Constraints |
|---|---|---|---|
| `order_id` | string | yes | Form `ORD-1234`; format checked in the service → `INVALID_ORDER_ID` |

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

### Error responses

`ORDER_NOT_CANCELLABLE` — `{ "order_id": "ORD-1001" }` (ORD-1001 is `shipped`):

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_CANCELLABLE",
    "retriable": false,
    "message": "Order ORD-1001 is shipped and can no longer be cancelled. No change was made.",
    "suggested_action": "Do not retry this cancellation. Tell the user the order is already shipped and only pending or processing orders can be cancelled.",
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
    "retriable": false,
    "message": "Order ORD-1002 is already cancelled. No change was made.",
    "suggested_action": "Do not retry; tell the user the order is already cancelled.",
    "current_status": "cancelled",
    "cancellable_statuses": ["pending", "processing"]
  }
}
```

`delivered` orders behave like `shipped`: `ORDER_NOT_CANCELLABLE` with
`current_status: "delivered"`.

`ORDER_NOT_FOUND` — `{ "order_id": "ORD-9999" }`:

```json
{
  "ok": false,
  "error": {
    "code": "ORDER_NOT_FOUND",
    "retriable": false,
    "message": "No order found with ID ORD-9999.",
    "suggested_action": "Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders."
  }
}
```

`INVALID_ORDER_ID` — `{ "order_id": "123" }`:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_ORDER_ID",
    "retriable": false,
    "message": "Order ID \"123\" is not valid.",
    "suggested_action": "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID."
  }
}
```

Schema rejections (`isError: true`, plain text; prefix
`Input validation error: Invalid arguments for tool cancel_order: `):

| Input | Reason text |
|---|---|
| `{}` | `order_id: Invalid input: expected string, received undefined` |
| `{ "order_id": 1006 }` | `order_id: Invalid input: expected string, received number` |
| `{ "order_id": "ORD-1006", "new_status": "cancelled" }` | `Unrecognized key: "new_status"` |

### Can it be cancelled?

| Current status | Can `cancel_order` succeed? | Otherwise |
|---|---|---|
| `pending` | ✅ → `cancelled` | — |
| `processing` | ✅ → `cancelled` | — |
| `shipped` | ❌ | `ORDER_NOT_CANCELLABLE`, `current_status: "shipped"` |
| `delivered` | ❌ | `ORDER_NOT_CANCELLABLE`, `current_status: "delivered"` |
| `cancelled` | ❌ | `ORDER_NOT_CANCELLABLE`, `current_status: "cancelled"`, message "already cancelled" |

### Examples (from the automated run, in order)

| # | Call | Result |
|---|---|---|
| 1 | `ord-1002` → cancel | success, `previous_status: "pending"`, `new_status: "cancelled"`; later `get_order` and `list_orders_by_customer "Amit"` show `cancelled` |
| 2 | `ORD-1002` → cancel again | `ORDER_NOT_CANCELLABLE`, `current_status: "cancelled"` |
| 3 | `ORD-1004` (`processing`) → cancel | success, `previous_status: "processing"` |
| 4 | `ORD-1001` (`shipped`) → cancel | `ORDER_NOT_CANCELLABLE`, `current_status: "shipped"`; order still `shipped` afterwards |
| 5 | `ORD-1003` (`delivered`) → cancel | `ORDER_NOT_CANCELLABLE`, `current_status: "delivered"` |
| 6 | `" ord-1005 "` (`pending`) → cancel | success, `order_id: "ORD-1005"` |
| 7 | `ORD-9999` → cancel | `ORDER_NOT_FOUND` |
| 8 | `"123"` → cancel | `INVALID_ORDER_ID` |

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
