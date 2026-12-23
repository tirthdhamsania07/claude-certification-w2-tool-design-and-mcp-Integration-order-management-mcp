/**
 * Smoke test for the Order Management MCP server.
 *
 * It starts the REAL server as a child process (stdio transport, the same way
 * MCP Inspector and Claude Code launch it), then drives it with a real MCP
 * client: tools/list, tools/call, including schema rejections and misuse cases.
 *
 * Tools under test: get_order, list_orders_by_customer, cancel_order.
 *
 * Run:  npm test
 */
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { orders } from "../src/data/orders.js";
import {
  cancelOrder,
  getOrder,
  listOrdersByCustomer,
} from "../src/services/order-service.js";

/* -------------------------------------------------------------------------- */
/* Test harness                                                               */
/* -------------------------------------------------------------------------- */

interface TestCase {
  name: string;
  section: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [];
let currentSection = "";

function section(title: string): void {
  currentSection = title;
}

function test(name: string, run: TestCase["run"]): void {
  tests.push({ name, section: currentSection, run });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

interface Outcome {
  isError: boolean;
  payload: Json;
  rawText: string;
}

/** What the last tool call / check sent and received, printed under PASS/FAIL. */
let lastExchange = "";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

console.log("Order Management MCP Server - smoke test log");
console.log(`Date:    ${new Date().toISOString()}`);
console.log("Command: npm test   (tsx tests/smoke.ts)");
console.log("Transport: stdio, spawning: node --import tsx src/index.ts");
console.log("Client:  @modelcontextprotocol/client StdioClientTransport");
console.log("Tools:   get_order, list_orders_by_customer, cancel_order");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", "src/index.ts"],
  cwd: projectRoot,
});

const client = new Client(
  { name: "order-smoke-test", version: "1.0.0" },
  { versionNegotiation: { mode: "auto" } },
);

/** Call one MCP tool over the wire and normalise the result for assertions. */
async function callTool(toolName: string, args: Record<string, unknown>): Promise<Outcome> {
  const result = await client.callTool({ name: toolName, arguments: args });
  const content = (result.content ?? []) as { type: string; text?: string }[];
  const rawText = content.find((block) => block.type === "text")?.text ?? "";
  let payload: Json = rawText;
  if (rawText !== "") {
    try {
      payload = JSON.parse(rawText);
    } catch {
      // Every tool failure should be JSON; keep the raw text if it ever is not.
    }
  }
  const isError = result.isError === true;
  lastExchange = `${toolName}(${JSON.stringify(args)})\n      -> isError=${isError} ${rawText}`;
  return { isError, payload, rawText };
}

function assertError(
  outcome: Outcome,
  expected: { code: string; currentStatus?: string; cancellableStatuses?: readonly string[] },
): void {
  assert.equal(outcome.isError, true, "expected isError=true");
  assert.equal(typeof outcome.payload, "object", "expected a JSON error envelope");
  assert.equal(outcome.payload.ok, false, "expected ok=false");
  assert.equal(outcome.payload.error.code, expected.code);
  assert.equal(typeof outcome.payload.error.message, "string");
  assert.ok(outcome.payload.error.message.length > 0, "message must not be empty");
  assert.equal(typeof outcome.payload.error.next_step, "string");
  assert.ok(outcome.payload.error.next_step.length > 0, "next_step must not be empty");
  assert.equal(outcome.payload.error.retryable, false);
  assert.equal("retriable" in outcome.payload.error, false, "old field 'retriable' must not be present");
  assert.equal(
    "suggested_action" in outcome.payload.error,
    false,
    "old field 'suggested_action' must not be present",
  );
  if (expected.currentStatus !== undefined) {
    assert.equal(outcome.payload.error.current_status, expected.currentStatus);
  }
  if (expected.cancellableStatuses !== undefined) {
    assert.deepEqual(outcome.payload.error.cancellable_statuses, expected.cancellableStatuses);
  }
}

/** Schema/argument rejections must now be structured JSON with code INVALID_INPUT, not plain text. */
function assertInvalidInput(outcome: Outcome): void {
  assertError(outcome, { code: "INVALID_INPUT" });
  assert.match(outcome.payload.error.message, /Invalid arguments for|idempotency_key|customer|limit|order_id/);
}

/* -------------------------------------------------------------------------- */
/* 1. Tool discovery                                                          */
/* -------------------------------------------------------------------------- */

section("1. Tool discovery (tools/list)");

test("T01 server exposes exactly get_order, list_orders_by_customer and cancel_order, each with a description and input schema", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, ["cancel_order", "get_order", "list_orders_by_customer"]);
  for (const tool of tools) {
    assert.ok(tool.description && tool.description.length > 100, `${tool.name}: description too short`);
    assert.ok(
      /Use this when/.test(tool.description ?? "") &&
        /Do not use this/.test(tool.description ?? ""),
      `${tool.name}: description must contain "Use this when" and "Do not use this"`,
    );
    assert.ok(tool.inputSchema, `${tool.name}: missing inputSchema`);
  }
  const summary = tools
    .map((tool) => `${tool.name} (${tool.description!.length} chars)`)
    .join(", ");
  lastExchange = `tools/list -> ${summary}`;
});

test("T02 schemas: strict objects, customer >= 2 chars, bounded limit 1-50, cancel_order takes order_id and optional idempotency_key", async () => {
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const getSchema = JSON.stringify(byName.get("get_order")?.inputSchema);
  const listSchema = JSON.stringify(byName.get("list_orders_by_customer")?.inputSchema);
  const cancelSchema = JSON.stringify(byName.get("cancel_order")?.inputSchema);

  assert.ok(listSchema.includes('"customer"'), "list_orders_by_customer should take customer");
  assert.ok(listSchema.includes('"minLength":2'), "list_orders_by_customer.customer should require >= 2 characters");
  assert.ok(
    listSchema.includes('"maximum":50') && listSchema.includes('"minimum":1'),
    "list_orders_by_customer.limit should be bounded 1..50",
  );
  assert.ok(cancelSchema.includes('"order_id"'), "cancel_order should take order_id");
  assert.ok(cancelSchema.includes('"idempotency_key"'), "cancel_order should take optional idempotency_key");
  assert.ok(!cancelSchema.includes("new_status"), "cancel_order should not take a status parameter");
  for (const [name, schema] of [
    ["get_order", getSchema],
    ["list_orders_by_customer", listSchema],
    ["cancel_order", cancelSchema],
  ] as const) {
    assert.ok(
      schema.includes('"additionalProperties":false'),
      `${name} should reject unknown properties`,
    );
  }
  lastExchange = `list_orders_by_customer.inputSchema -> ${listSchema}\n      cancel_order.inputSchema -> ${cancelSchema}`;
});

/* -------------------------------------------------------------------------- */
/* 2. get_order                                                               */
/* -------------------------------------------------------------------------- */

section("2. get_order");

test("G01 existing order ORD-1001 returns full order details", async () => {
  const outcome = await callTool("get_order", { order_id: "ORD-1001" });
  assert.equal(outcome.isError, false);
  assert.deepEqual(outcome.payload, {
    ok: true,
    order: {
      order_id: "ORD-1001",
      customer: "Rahul",
      product: "Laptop",
      quantity: 1,
      status: "shipped",
      total: 55000,
    },
  });
});

test("G02 lowercase and surrounding spaces are normalised (' ord-1005 ')", async () => {
  const outcome = await callTool("get_order", { order_id: " ord-1005 " });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.order.order_id, "ORD-1005");
});

test("G03 unknown order ORD-9999 returns ORDER_NOT_FOUND with a next step", async () => {
  const outcome = await callTool("get_order", { order_id: "ORD-9999" });
  assertError(outcome, { code: "ORDER_NOT_FOUND" });
  assert.match(outcome.payload.error.next_step, /list_orders_by_customer/);
});

test("G04 malformed order ID '123' returns INVALID_ORDER_ID", async () => {
  const outcome = await callTool("get_order", { order_id: "123" });
  assertError(outcome, { code: "INVALID_ORDER_ID" });
  assert.match(outcome.payload.error.next_step, /list_orders_by_customer/);
});

test("G05 missing order_id returns structured INVALID_INPUT (not plain-text validation)", async () => {
  const outcome = await callTool("get_order", {});
  assertInvalidInput(outcome);
});

test("G06 order_id of the wrong type (number 1001) returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("get_order", { order_id: 1001 });
  assertInvalidInput(outcome);
});

test("G07 unexpected extra field returns structured INVALID_INPUT (strict input schema)", async () => {
  const outcome = await callTool("get_order", { order_id: "ORD-1001", debug: true });
  assertInvalidInput(outcome);
});

/* -------------------------------------------------------------------------- */
/* 3. list_orders_by_customer (before any cancellations)                      */
/* -------------------------------------------------------------------------- */

section("3. list_orders_by_customer");

test("L01 customer='Rahul' returns exactly Rahul's order ORD-1001", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Rahul" });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.ok, true);
  assert.equal(outcome.payload.customer, "Rahul");
  assert.deepEqual(outcome.payload.orders, [
    {
      order_id: "ORD-1001",
      customer: "Rahul",
      product: "Laptop",
      quantity: 1,
      status: "shipped",
      total: 55000,
    },
  ]);
  assert.equal(outcome.payload.count, 1);
  assert.equal(outcome.payload.total_matching, 1);
  assert.equal(outcome.payload.truncated, false);
});

test("L02 matching ignores case and surrounding spaces ('  rAhUl ')", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "  rAhUl " });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.count, 1);
  assert.equal(outcome.payload.orders[0].order_id, "ORD-1001");
});

test("L03 partial name 'Ra' matches Rahul, Raj and Vikram (ORD-1001, ORD-1005, ORD-1007)", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Ra" });
  assert.equal(outcome.isError, false);
  assert.deepEqual(
    outcome.payload.orders.map((order: Json) => order.order_id),
    ["ORD-1001", "ORD-1005", "ORD-1007"],
  );
  assert.equal(outcome.payload.count, 3);
  assert.equal(outcome.payload.total_matching, 3);
  assert.equal(outcome.payload.truncated, false);
});

test("L04 partial name 'ra' with limit=2 returns two orders and reports truncation", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "ra", limit: 2 });
  assert.equal(outcome.isError, false);
  assert.deepEqual(
    outcome.payload.orders.map((order: Json) => order.order_id),
    ["ORD-1001", "ORD-1005"],
  );
  assert.equal(outcome.payload.count, 2);
  assert.equal(outcome.payload.total_matching, 3);
  assert.equal(outcome.payload.truncated, true);
});

test("L05 a customer with no orders ('Virat') is a SUCCESS with an empty list, not an error", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Virat" });
  assert.equal(outcome.isError, false);
  assert.deepEqual(outcome.payload, {
    ok: true,
    customer: "Virat",
    orders: [],
    count: 0,
    total_matching: 0,
    truncated: false,
  });
});

test("L06 whitespace-only customer ('   ') passes the length check but returns INVALID_CUSTOMER from the service", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "   " });
  assertError(outcome, { code: "INVALID_CUSTOMER" });
});

test("L07 customer 'a' (shorter than 2 characters) returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "a" });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /customer/);
});

test("L08 missing customer returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("list_orders_by_customer", {});
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /customer/);
});

test("L09 customer of the wrong type (number 123) returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: 123 });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /customer/);
});

test("L10 limit=0 returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Rahul", limit: 0 });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /limit/);
});

test("L11 limit=51 returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Rahul", limit: 51 });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /limit/);
});

test("L12 non-integer (2.5) and wrong-type ('2') limits return structured INVALID_INPUT", async () => {
  const nonInteger = await callTool("list_orders_by_customer", { customer: "Rahul", limit: 2.5 });
  assertInvalidInput(nonInteger);
  const wrongType = await callTool("list_orders_by_customer", { customer: "Rahul", limit: "2" });
  assertInvalidInput(wrongType);
  lastExchange = `non-integer limit -> ${nonInteger.rawText}\n      wrong-type limit -> ${wrongType.rawText}`;
});

test("L13 unknown extra field (status) returns structured INVALID_INPUT (strict input schema)", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Rahul", status: "pending" });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /Unrecognized key/);
});

/* -------------------------------------------------------------------------- */
/* 4. cancel_order + persistence                                              */
/* -------------------------------------------------------------------------- */

section("4. cancel_order");

test("K01 pending order ORD-1002 can be cancelled (pending -> cancelled)", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1002" });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.ok, true);
  assert.equal(outcome.payload.order_id, "ORD-1002");
  assert.equal(outcome.payload.previous_status, "pending");
  assert.equal(outcome.payload.new_status, "cancelled");
  assert.equal(outcome.payload.order.status, "cancelled");
});

test("K02 get_order ORD-1002 now shows cancelled (change is kept in memory)", async () => {
  const outcome = await callTool("get_order", { order_id: "ORD-1002" });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.order.status, "cancelled");
});

test("K03 list_orders_by_customer 'Amit' shows ORD-1002 as cancelled", async () => {
  const outcome = await callTool("list_orders_by_customer", { customer: "Amit" });
  assert.equal(outcome.isError, false);
  assert.deepEqual(
    outcome.payload.orders.map((order: Json) => [order.order_id, order.status]),
    [["ORD-1002", "cancelled"]],
  );
});

test("K04 cancelling ORD-1002 again returns ORDER_NOT_CANCELLABLE (already cancelled)", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1002" });
  assertError(outcome, {
    code: "ORDER_NOT_CANCELLABLE",
    currentStatus: "cancelled",
    cancellableStatuses: ["pending", "processing"],
  });
  assert.match(outcome.payload.error.message, /already cancelled/);
});

test("K05 processing order ORD-1004 can be cancelled (processing -> cancelled)", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1004" });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.previous_status, "processing");
  assert.equal(outcome.payload.new_status, "cancelled");
  assert.equal(outcome.payload.order.status, "cancelled");
});

test("K06 shipped order ORD-1001 cannot be cancelled", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1001" });
  assertError(outcome, {
    code: "ORDER_NOT_CANCELLABLE",
    currentStatus: "shipped",
    cancellableStatuses: ["pending", "processing"],
  });
  assert.match(outcome.payload.error.message, /shipped and can no longer be cancelled/);
});

test("K07 rejected cancellation leaves ORD-1001 unchanged (still shipped)", async () => {
  const outcome = await callTool("get_order", { order_id: "ORD-1001" });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.order.status, "shipped");
});

test("K08 delivered order ORD-1003 cannot be cancelled", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1003" });
  assertError(outcome, {
    code: "ORDER_NOT_CANCELLABLE",
    currentStatus: "delivered",
    cancellableStatuses: ["pending", "processing"],
  });
});

test("K09 lowercase and surrounding spaces are accepted by cancel_order (' ord-1005 ')", async () => {
  const outcome = await callTool("cancel_order", { order_id: " ord-1005 " });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.order_id, "ORD-1005");
  assert.equal(outcome.payload.previous_status, "pending");
  assert.equal(outcome.payload.new_status, "cancelled");
});

test("K10 unknown order ORD-9999 returns ORDER_NOT_FOUND", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-9999" });
  assertError(outcome, { code: "ORDER_NOT_FOUND" });
});

test("K11 malformed order ID '123' returns INVALID_ORDER_ID", async () => {
  const outcome = await callTool("cancel_order", { order_id: "123" });
  assertError(outcome, { code: "INVALID_ORDER_ID" });
});

test("K12 missing order_id returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("cancel_order", {});
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /order_id/);
});

test("K13 order_id of the wrong type (number 1006) returns structured INVALID_INPUT", async () => {
  const outcome = await callTool("cancel_order", { order_id: 1006 });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /order_id/);
});

test("K14 an unexpected field (the old new_status parameter) returns structured INVALID_INPUT (strict input schema)", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1006", new_status: "cancelled" });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /Unrecognized key/);
});

test("K15 cancel_order with idempotency_key cancels ORD-1007 once (pending -> cancelled)", async () => {
  const outcome = await callTool("cancel_order", {
    order_id: "ORD-1007",
    idempotency_key: "smoke-cancel-1007",
  });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.ok, true);
  assert.equal(outcome.payload.previous_status, "pending");
  assert.equal(outcome.payload.new_status, "cancelled");
  assert.equal(outcome.payload.idempotent_replay, undefined);
});

test("K16 repeating cancel_order with the same key replays the original result (idempotent_replay: true)", async () => {
  const outcome = await callTool("cancel_order", {
    order_id: "ORD-1007",
    idempotency_key: "smoke-cancel-1007",
  });
  assert.equal(outcome.isError, false);
  assert.equal(outcome.payload.ok, true);
  assert.equal(outcome.payload.order_id, "ORD-1007");
  assert.equal(outcome.payload.previous_status, "pending");
  assert.equal(outcome.payload.new_status, "cancelled");
  assert.equal(outcome.payload.idempotent_replay, true);
  const reread = await callTool("get_order", { order_id: "ORD-1007" });
  assert.equal(reread.payload.order.status, "cancelled");
});

test("K17 reusing the same idempotency_key for a different order returns IDEMPOTENCY_KEY_CONFLICT", async () => {
  const outcome = await callTool("cancel_order", {
    order_id: "ORD-1006",
    idempotency_key: "smoke-cancel-1007",
  });
  assertError(outcome, { code: "IDEMPOTENCY_KEY_CONFLICT" });
  const reread = await callTool("get_order", { order_id: "ORD-1006" });
  assert.equal(reread.payload.order.status, "shipped");
});

test("K18 whitespace-only idempotency_key returns structured INVALID_INPUT and changes nothing", async () => {
  const outcome = await callTool("cancel_order", { order_id: "ORD-1006", idempotency_key: "   " });
  assertInvalidInput(outcome);
  assert.match(outcome.payload.error.message, /idempotency_key/);
  const reread = await callTool("get_order", { order_id: "ORD-1006" });
  assert.equal(reread.payload.order.status, "shipped");
});

test("K19 a new idempotency_key for an already cancelled order returns ORDER_NOT_CANCELLABLE", async () => {
  const outcome = await callTool("cancel_order", {
    order_id: "ORD-1007",
    idempotency_key: "smoke-cancel-1007-other",
  });
  assertError(outcome, {
    code: "ORDER_NOT_CANCELLABLE",
    currentStatus: "cancelled",
    cancellableStatuses: ["pending", "processing"],
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Unknown tool                                                            */
/* -------------------------------------------------------------------------- */

section("5. Unknown tool");

test("X01 calling a tool that does not exist fails gracefully (no crash, no invented tool)", async () => {
  try {
    const outcome = await callTool("delete_order", { order_id: "ORD-1001" });
    assert.equal(outcome.isError, true);
  } catch (error) {
    // A protocol-level error is also an acceptable graceful refusal.
    lastExchange = `delete_order({"order_id":"ORD-1001"})\n      -> protocol error: ${error instanceof Error ? error.message : String(error)}`;
  }
});

/* -------------------------------------------------------------------------- */
/* 6. Service-level checks (rules the MCP schema already blocks earlier)      */
/* -------------------------------------------------------------------------- */

section("6. Service layer (called directly, bypassing the MCP schema)");

test("S01 listOrdersByCustomer({customer:'a'}) returns INVALID_CUSTOMER", () => {
  const result = listOrdersByCustomer({ customer: "a" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "INVALID_CUSTOMER");
  lastExchange = `listOrdersByCustomer({customer:"a"})\n      -> ${JSON.stringify(result)}`;
});

test("S02 listOrdersByCustomer({customer:'Rahul', limit:0}) returns INVALID_LIMIT", () => {
  const result = listOrdersByCustomer({ customer: "Rahul", limit: 0 });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "INVALID_LIMIT");
  lastExchange = `listOrdersByCustomer({customer:"Rahul",limit:0})\n      -> ${JSON.stringify(result)}`;
});

test("S03 a customer with no orders is a SUCCESS with an empty list (empty store)", () => {
  const saved = orders.splice(0, orders.length);
  try {
    const result = listOrdersByCustomer({ customer: "Rahul" });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.orders, []);
      assert.equal(result.count, 0);
      assert.equal(result.total_matching, 0);
      assert.equal(result.truncated, false);
    }
    lastExchange = `listOrdersByCustomer({customer:"Rahul"}) with an empty store\n      -> ${JSON.stringify(result)}`;
  } finally {
    orders.push(...saved);
  }
});

test("S04 results are copies: mutating a cancelled order's result does not change the stored order", () => {
  const cancelled = cancelOrder("ORD-1007");
  assert.equal(cancelled.ok, true);
  if (cancelled.ok) cancelled.order.status = "shipped";
  const reread = getOrder("ORD-1007");
  assert.equal(reread.ok, true);
  if (reread.ok) assert.equal(reread.order.status, "cancelled");
  lastExchange = "cancelOrder('ORD-1007'), mutate the returned order -> stored status stays 'cancelled'";
});

test("S05 getOrder returns a copy: mutating the result does not change the stored order", () => {
  const first = getOrder("ORD-1001");
  assert.equal(first.ok, true);
  if (first.ok) first.order.status = "cancelled";
  const second = getOrder("ORD-1001");
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.order.status, "shipped");
  lastExchange = "getOrder('ORD-1001') twice, mutating the first copy -> stored status stays 'shipped'";
});

/* -------------------------------------------------------------------------- */
/* Run                                                                        */
/* -------------------------------------------------------------------------- */

let passed = 0;
const failed: string[] = [];

try {
  await client.connect(transport);
  let printedSection = "";
  for (const item of tests) {
    if (item.section !== printedSection) {
      printedSection = item.section;
      console.log(`\n== ${item.section} ==`);
    }
    lastExchange = "";
    try {
      await item.run();
      passed += 1;
      console.log(`PASS  ${item.name}`);
      if (lastExchange) console.log(`      ${lastExchange}`);
    } catch (error) {
      failed.push(item.name);
      console.log(`FAIL  ${item.name}`);
      const message = error instanceof Error ? error.message : String(error);
      console.log(`      ${message.split("\n").slice(0, 8).join("\n      ")}`);
      if (lastExchange) console.log(`      ${lastExchange}`);
    }
  }
} finally {
  await client.close();
}

console.log(`\nRESULT ${passed}/${tests.length} checks passed, ${failed.length} failed`);
if (failed.length > 0) {
  console.log("Failed checks:");
  for (const name of failed) console.log(`  - ${name}`);
  process.exitCode = 1;
}
