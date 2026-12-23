# Misuse Test Log — Order Management MCP Server

- **Date:** 2026-12-23T07:02:56.916Z
- **Command:** `npm run test:misuse` (`tsx tests/misuse.ts`)
- **Transport:** stdio, spawning the real server (`node --import tsx src/index.ts`)
- **Client:** `@modelcontextprotocol/client` (`StdioClientTransport`)
- **Result:** **26/26 misuse cases passed** (0 failed)

Every case calls the real server the same way Claude Code does. Each failure is returned as an
MCP tool result with `isError: true` and one JSON text block:

```json
{ "ok": false, "error": { "code": "...", "message": "...", "next_step": "...", "retryable": false } }
```

`retryable` is `false` for every misuse case below. `current_status` and `cancellable_statuses`
appear only on `ORDER_NOT_CANCELLABLE`. Unknown IDs and unsafe inputs leave the stored orders unchanged
(each business refusal is followed by a `get_order` verification call).

## Summary

| # | Test | Input | Expected behavior | Actual result | Status |
|---|---|---|---|---|---|
| M01 | get_order — missing required field (order_id) | `get_order({})` | isError=true, INVALID_INPUT, retryable=false; message names order_id; next_step explains how to call get_order | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: order_id: Invalid input: expected string, received undefined","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}` | **PASS** |
| M02 | get_order — wrong data type (order_id is a number) | `get_order({"order_id":1001})` | isError=true, INVALID_INPUT; message says order_id must be a string | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: order_id: Invalid input: expected string, received number","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}` | **PASS** |
| M03 | get_order — unexpected extra field (debug) | `get_order({"order_id":"ORD-1001","debug":true})` | isError=true, INVALID_INPUT; message reports the unrecognized key | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: Unrecognized key: \"debug\"","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}` | **PASS** |
| M04 | get_order — wrong ID format ('123') | `get_order({"order_id":"123"})` | isError=true, INVALID_ORDER_ID, retryable=false; next_step shows the ORD-1234 format | `{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"123\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}` | **PASS** |
| M05 | get_order — well-formed but unknown order (ORD-9999) | `get_order({"order_id":"ORD-9999"})` | isError=true, ORDER_NOT_FOUND, retryable=false; next_step suggests confirming the ID or listing by customer | `{"ok":false,"error":{"code":"ORDER_NOT_FOUND","message":"No order found with ID ORD-9999.","next_step":"Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.","retryable":false}}` | **PASS** |
| M06 | get_order — oversized input (10,000-character order_id) | `get_order({"order_id":"XXXXXXXXXXXX... (10000-character string)"})` | isError=true, INVALID_ORDER_ID; the error does not echo the whole 10,000-character input | `{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX... (10000 chars)\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}` | **PASS** |
| M07 | list_orders_by_customer — missing required field (customer) | `list_orders_by_customer({})` | isError=true, INVALID_INPUT; message names customer | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: customer: Invalid input: expected string, received undefined","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}` | **PASS** |
| M08 | list_orders_by_customer — customer shorter than 2 characters ('a') | `list_orders_by_customer({"customer":"a"})` | isError=true, INVALID_INPUT; message names customer | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: customer: Too small: expected string to have >=2 characters","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}` | **PASS** |
| M09 | list_orders_by_customer — limit below range (0) | `list_orders_by_customer({"customer":"Rahul","limit":0})` | isError=true, INVALID_INPUT; message names limit | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: limit: Too small: expected number to be >=1","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}` | **PASS** |
| M10 | list_orders_by_customer — limit of the wrong type ("2") | `list_orders_by_customer({"customer":"Rahul","limit":"2"})` | isError=true, INVALID_INPUT; message names limit | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: limit: Invalid input: expected number, received string","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}` | **PASS** |
| M11 | list_orders_by_customer — unexpected extra field (status) | `list_orders_by_customer({"customer":"Rahul","status":"pending"})` | isError=true, INVALID_INPUT; message reports the unrecognized key | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: Unrecognized key: \"status\"","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}` | **PASS** |
| M12 | list_orders_by_customer — whitespace-only customer ('   ') | `list_orders_by_customer({"customer":"   "})` | isError=true, INVALID_CUSTOMER, retryable=false; next_step asks for the customer's name | `{"ok":false,"error":{"code":"INVALID_CUSTOMER","message":"Customer name \"   \" is too short to search with.","next_step":"Ask the user for the customer's name (at least 2 characters) and call list_orders_by_customer again.","retryable":false}}` | **PASS** |
| M13 | cancel_order — missing required field (order_id) | `cancel_order({})` | isError=true, INVALID_INPUT; message names order_id | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: order_id: Invalid input: expected string, received undefined","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}` | **PASS** |
| M14 | cancel_order — wrong data type (order_id is a number) | `cancel_order({"order_id":1002})` | isError=true, INVALID_INPUT; message says order_id must be a string | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: order_id: Invalid input: expected string, received number","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}` | **PASS** |
| M15 | cancel_order — unexpected extra field (new_status) | `cancel_order({"order_id":"ORD-1006","new_status":"cancelled"})` | isError=true, INVALID_INPUT; message reports the unrecognized key | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: Unrecognized key: \"new_status\"","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}` | **PASS** |
| M16 | cancel_order — wrong ID format ('123') | `cancel_order({"order_id":"123"})` | isError=true, INVALID_ORDER_ID, retryable=false | `{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"123\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}` | **PASS** |
| M17 | cancel_order — well-formed but unknown order (ORD-9999) | `cancel_order({"order_id":"ORD-9999"})` | isError=true, ORDER_NOT_FOUND, retryable=false | `{"ok":false,"error":{"code":"ORDER_NOT_FOUND","message":"No order found with ID ORD-9999.","next_step":"Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.","retryable":false}}` | **PASS** |
| M18 | cancel_order — order already shipped (ORD-1001) | `cancel_order({"order_id":"ORD-1001"})` | isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=shipped, cancellable_statuses=[pending, processing]; order stays shipped | `{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1001 is shipped and can no longer be cancelled. No change was made.","next_step":"Do not retry this cancellation. Tell the user the order is already shipped and only pending or processing orders can be cancelled.","retryable":false,"current_status":"shipped","cancellable_statuses":["pending","processing"]}}` | **PASS** |
| M19 | cancel_order — order already delivered (ORD-1003) | `cancel_order({"order_id":"ORD-1003"})` | isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=delivered; order stays delivered | `{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1003 is delivered and can no longer be cancelled. No change was made.","next_step":"Do not retry this cancellation. Tell the user the order is already delivered and only pending or processing orders can be cancelled.","retryable":false,"current_status":"delivered","cancellable_statuses":["pending","processing"]}}` | **PASS** |
| M20 | cancel_order — order already cancelled (ORD-1008) | `cancel_order({"order_id":"ORD-1008"})` | isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; message says already cancelled | `{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1008 is already cancelled. No change was made.","next_step":"Do not retry; tell the user the order is already cancelled.","retryable":false,"current_status":"cancelled","cancellable_statuses":["pending","processing"]}}` | **PASS** |
| M21 | cancel_order — valid cancellation with idempotency_key (ORD-1002, key misuse-cancel-1002) | `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002"})` | isError=false, ok=true, previous_status=pending, new_status=cancelled, no idempotent_replay on first call | `{"ok":true,"order_id":"ORD-1002","previous_status":"pending","new_status":"cancelled","order":{"order_id":"ORD-1002","customer":"Amit","product":"Mobile","quantity":1,"status":"cancelled","total":18000}}` | **PASS** |
| M22 | cancel_order — duplicate request: same order + same idempotency_key again | `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002"})` | isError=false, ok=true, same original success replayed (previous_status=pending, new_status=cancelled), idempotent_replay=true, no second change | `{"ok":true,"order_id":"ORD-1002","previous_status":"pending","new_status":"cancelled","order":{"order_id":"ORD-1002","customer":"Amit","product":"Mobile","quantity":1,"status":"cancelled","total":18000},"idempotent_replay":true}` | **PASS** |
| M23 | cancel_order — same idempotency_key reused for a different order (ORD-1004) | `cancel_order({"order_id":"ORD-1004","idempotency_key":"misuse-cancel-1002"})` | isError=true, IDEMPOTENCY_KEY_CONFLICT, retryable=false; ORD-1004 is left processing | `{"ok":false,"error":{"code":"IDEMPOTENCY_KEY_CONFLICT","message":"Idempotency key \"misuse-cancel-1002\" was already used to cancel order ORD-1002; it cannot be reused for ORD-1004. No change was made.","next_step":"Use the same order_id (ORD-1002) with this key to retrieve the original result, or use a new idempotency_key to cancel ORD-1004.","retryable":false}}` | **PASS** |
| M24 | cancel_order — whitespace-only idempotency_key ('   ') | `cancel_order({"order_id":"ORD-1006","idempotency_key":"   "})` | isError=true, INVALID_INPUT; ORD-1006 is left shipped | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"idempotency_key must be 1-200 non-whitespace characters; received an empty value.","next_step":"Pass a non-empty idempotency_key of at most 200 characters, or omit idempotency_key to cancel without idempotency protection.","retryable":false}}` | **PASS** |
| M25 | cancel_order — empty idempotency_key ('') | `cancel_order({"order_id":"ORD-1006","idempotency_key":""})` | isError=true, INVALID_INPUT; ORD-1006 is left shipped | `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: idempotency_key: Too small: expected string to have >=1 characters","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}` | **PASS** |
| M26 | cancel_order — already cancelled order with a new idempotency_key (ORD-1002) | `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002-new"})` | isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; only the original key replays | `{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1002 is already cancelled. No change was made.","next_step":"Do not retry; tell the user the order is already cancelled.","retryable":false,"current_status":"cancelled","cancellable_statuses":["pending","processing"]}}` | **PASS** |

## Raw exchanges (input and returned payload)

### M01 — get_order — missing required field (order_id) — PASS

- **Input:** `get_order({})`
- **Expected behavior:** isError=true, INVALID_INPUT, retryable=false; message names order_id; next_step explains how to call get_order
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: order_id: Invalid input: expected string, received undefined","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}
```

### M02 — get_order — wrong data type (order_id is a number) — PASS

- **Input:** `get_order({"order_id":1001})`
- **Expected behavior:** isError=true, INVALID_INPUT; message says order_id must be a string
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: order_id: Invalid input: expected string, received number","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}
```

### M03 — get_order — unexpected extra field (debug) — PASS

- **Input:** `get_order({"order_id":"ORD-1001","debug":true})`
- **Expected behavior:** isError=true, INVALID_INPUT; message reports the unrecognized key
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for get_order: Unrecognized key: \"debug\"","next_step":"Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.","retryable":false}}
```

### M04 — get_order — wrong ID format ('123') — PASS

- **Input:** `get_order({"order_id":"123"})`
- **Expected behavior:** isError=true, INVALID_ORDER_ID, retryable=false; next_step shows the ORD-1234 format
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"123\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}
```

### M05 — get_order — well-formed but unknown order (ORD-9999) — PASS

- **Input:** `get_order({"order_id":"ORD-9999"})`
- **Expected behavior:** isError=true, ORDER_NOT_FOUND, retryable=false; next_step suggests confirming the ID or listing by customer
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_FOUND","message":"No order found with ID ORD-9999.","next_step":"Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.","retryable":false}}
```

### M06 — get_order — oversized input (10,000-character order_id) — PASS

- **Input:** `get_order({"order_id":"XXXXXXXXXXXX... (10000-character string)"})`
- **Expected behavior:** isError=true, INVALID_ORDER_ID; the error does not echo the whole 10,000-character input
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX... (10000 chars)\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}
```

### M07 — list_orders_by_customer — missing required field (customer) — PASS

- **Input:** `list_orders_by_customer({})`
- **Expected behavior:** isError=true, INVALID_INPUT; message names customer
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: customer: Invalid input: expected string, received undefined","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}
```

### M08 — list_orders_by_customer — customer shorter than 2 characters ('a') — PASS

- **Input:** `list_orders_by_customer({"customer":"a"})`
- **Expected behavior:** isError=true, INVALID_INPUT; message names customer
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: customer: Too small: expected string to have >=2 characters","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}
```

### M09 — list_orders_by_customer — limit below range (0) — PASS

- **Input:** `list_orders_by_customer({"customer":"Rahul","limit":0})`
- **Expected behavior:** isError=true, INVALID_INPUT; message names limit
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: limit: Too small: expected number to be >=1","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}
```

### M10 — list_orders_by_customer — limit of the wrong type ("2") — PASS

- **Input:** `list_orders_by_customer({"customer":"Rahul","limit":"2"})`
- **Expected behavior:** isError=true, INVALID_INPUT; message names limit
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: limit: Invalid input: expected number, received string","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}
```

### M11 — list_orders_by_customer — unexpected extra field (status) — PASS

- **Input:** `list_orders_by_customer({"customer":"Rahul","status":"pending"})`
- **Expected behavior:** isError=true, INVALID_INPUT; message reports the unrecognized key
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for list_orders_by_customer: Unrecognized key: \"status\"","next_step":"Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.","retryable":false}}
```

### M12 — list_orders_by_customer — whitespace-only customer ('   ') — PASS

- **Input:** `list_orders_by_customer({"customer":"   "})`
- **Expected behavior:** isError=true, INVALID_CUSTOMER, retryable=false; next_step asks for the customer's name
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_CUSTOMER","message":"Customer name \"   \" is too short to search with.","next_step":"Ask the user for the customer's name (at least 2 characters) and call list_orders_by_customer again.","retryable":false}}
```

### M13 — cancel_order — missing required field (order_id) — PASS

- **Input:** `cancel_order({})`
- **Expected behavior:** isError=true, INVALID_INPUT; message names order_id
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: order_id: Invalid input: expected string, received undefined","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}
```

### M14 — cancel_order — wrong data type (order_id is a number) — PASS

- **Input:** `cancel_order({"order_id":1002})`
- **Expected behavior:** isError=true, INVALID_INPUT; message says order_id must be a string
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: order_id: Invalid input: expected string, received number","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}
```

### M15 — cancel_order — unexpected extra field (new_status) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1006","new_status":"cancelled"})`
- **Expected behavior:** isError=true, INVALID_INPUT; message reports the unrecognized key
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: Unrecognized key: \"new_status\"","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}
```

### M16 — cancel_order — wrong ID format ('123') — PASS

- **Input:** `cancel_order({"order_id":"123"})`
- **Expected behavior:** isError=true, INVALID_ORDER_ID, retryable=false
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_ORDER_ID","message":"Order ID \"123\" is not valid.","next_step":"Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.","retryable":false}}
```

### M17 — cancel_order — well-formed but unknown order (ORD-9999) — PASS

- **Input:** `cancel_order({"order_id":"ORD-9999"})`
- **Expected behavior:** isError=true, ORDER_NOT_FOUND, retryable=false
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_FOUND","message":"No order found with ID ORD-9999.","next_step":"Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.","retryable":false}}
```

### M18 — cancel_order — order already shipped (ORD-1001) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1001"})`
- **Expected behavior:** isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=shipped, cancellable_statuses=[pending, processing]; order stays shipped
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1001 is shipped and can no longer be cancelled. No change was made.","next_step":"Do not retry this cancellation. Tell the user the order is already shipped and only pending or processing orders can be cancelled.","retryable":false,"current_status":"shipped","cancellable_statuses":["pending","processing"]}}
```

- verify: get_order({"order_id":"ORD-1001"}) -> status=shipped

### M19 — cancel_order — order already delivered (ORD-1003) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1003"})`
- **Expected behavior:** isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=delivered; order stays delivered
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1003 is delivered and can no longer be cancelled. No change was made.","next_step":"Do not retry this cancellation. Tell the user the order is already delivered and only pending or processing orders can be cancelled.","retryable":false,"current_status":"delivered","cancellable_statuses":["pending","processing"]}}
```

- verify: get_order({"order_id":"ORD-1003"}) -> status=delivered

### M20 — cancel_order — order already cancelled (ORD-1008) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1008"})`
- **Expected behavior:** isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; message says already cancelled
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1008 is already cancelled. No change was made.","next_step":"Do not retry; tell the user the order is already cancelled.","retryable":false,"current_status":"cancelled","cancellable_statuses":["pending","processing"]}}
```

- verify: get_order({"order_id":"ORD-1008"}) -> status=cancelled

### M21 — cancel_order — valid cancellation with idempotency_key (ORD-1002, key misuse-cancel-1002) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002"})`
- **Expected behavior:** isError=false, ok=true, previous_status=pending, new_status=cancelled, no idempotent_replay on first call
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":true,"order_id":"ORD-1002","previous_status":"pending","new_status":"cancelled","order":{"order_id":"ORD-1002","customer":"Amit","product":"Mobile","quantity":1,"status":"cancelled","total":18000}}
```

- verify: get_order({"order_id":"ORD-1002"}) -> status=cancelled

### M22 — cancel_order — duplicate request: same order + same idempotency_key again — PASS

- **Input:** `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002"})`
- **Expected behavior:** isError=false, ok=true, same original success replayed (previous_status=pending, new_status=cancelled), idempotent_replay=true, no second change
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":true,"order_id":"ORD-1002","previous_status":"pending","new_status":"cancelled","order":{"order_id":"ORD-1002","customer":"Amit","product":"Mobile","quantity":1,"status":"cancelled","total":18000},"idempotent_replay":true}
```

- verify: get_order({"order_id":"ORD-1002"}) -> status=cancelled

### M23 — cancel_order — same idempotency_key reused for a different order (ORD-1004) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1004","idempotency_key":"misuse-cancel-1002"})`
- **Expected behavior:** isError=true, IDEMPOTENCY_KEY_CONFLICT, retryable=false; ORD-1004 is left processing
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"IDEMPOTENCY_KEY_CONFLICT","message":"Idempotency key \"misuse-cancel-1002\" was already used to cancel order ORD-1002; it cannot be reused for ORD-1004. No change was made.","next_step":"Use the same order_id (ORD-1002) with this key to retrieve the original result, or use a new idempotency_key to cancel ORD-1004.","retryable":false}}
```

- verify: get_order({"order_id":"ORD-1004"}) -> status=processing

### M24 — cancel_order — whitespace-only idempotency_key ('   ') — PASS

- **Input:** `cancel_order({"order_id":"ORD-1006","idempotency_key":"   "})`
- **Expected behavior:** isError=true, INVALID_INPUT; ORD-1006 is left shipped
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"idempotency_key must be 1-200 non-whitespace characters; received an empty value.","next_step":"Pass a non-empty idempotency_key of at most 200 characters, or omit idempotency_key to cancel without idempotency protection.","retryable":false}}
```

- verify: get_order({"order_id":"ORD-1006"}) -> status=shipped

### M25 — cancel_order — empty idempotency_key ('') — PASS

- **Input:** `cancel_order({"order_id":"ORD-1006","idempotency_key":""})`
- **Expected behavior:** isError=true, INVALID_INPUT; ORD-1006 is left shipped
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid arguments for cancel_order: idempotency_key: Too small: expected string to have >=1 characters","next_step":"Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.","retryable":false}}
```

- verify: get_order({"order_id":"ORD-1006"}) -> status=shipped

### M26 — cancel_order — already cancelled order with a new idempotency_key (ORD-1002) — PASS

- **Input:** `cancel_order({"order_id":"ORD-1002","idempotency_key":"misuse-cancel-1002-new"})`
- **Expected behavior:** isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; only the original key replays
- **Returned (`isError: true` for failures, `false` for the cancellation cases):**

```json
{"ok":false,"error":{"code":"ORDER_NOT_CANCELLABLE","message":"Order ORD-1002 is already cancelled. No change was made.","next_step":"Do not retry; tell the user the order is already cancelled.","retryable":false,"current_status":"cancelled","cancellable_statuses":["pending","processing"]}}
```

- verify: get_order({"order_id":"ORD-1002"}) -> status=cancelled

## Not applicable to this sample server

These cases from the reading list are documented as N/A rather than tested, because the server has no
login/ownership layer, no inventory and no external dependency:

| Case | Status | Why |
|---|---|---|
| Unauthorized — accessing another user's order | N/A | The sample server has no login, user identity or ownership model, so there is no "current user" to check an order against. A mock check would not be a real authorization boundary. |
| Product with zero stock | N/A | Orders have no inventory or stock field and there is no product catalog, so there is no stock check to fail. |
| Service timeout | N/A | All data is in memory and every operation is synchronous; there is no external service or database that can time out. Unexpected exceptions are caught per handler and returned as `INTERNAL_ERROR` with `retryable: true`. |
| Malformed raw JSON / oversized message body | Outside the tools | Invalid raw JSON-RPC is rejected by the MCP protocol/SDK before any tool runs. Oversized field input is covered by M06: a 10,000-character `order_id` returns `INVALID_ORDER_ID` with the echo shortened to `XXXX... (10000 chars)`. |

## Error codes exercised

| Code | Layer | Cases |
|---|---|---|
| `INVALID_INPUT` | schema validation (wrapped by `server.ts`), plus service-level key checks | M01–M03, M07–M11, M13–M15, M24, M25 |
| `INVALID_ORDER_ID` | service | M04, M06, M16 |
| `ORDER_NOT_FOUND` | service | M05, M17 |
| `INVALID_CUSTOMER` | service | M12 |
| `ORDER_NOT_CANCELLABLE` | service | M18–M20, M26 |
| `IDEMPOTENCY_KEY_CONFLICT` | service | M23 |

The full raw console output is in [`misuse.log`](./misuse.log).

