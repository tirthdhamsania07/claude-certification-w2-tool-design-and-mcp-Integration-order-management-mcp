/**
 * Misuse test log for the hardened Order Management MCP server.
 *
 * Starts the REAL server over stdio (the same way Claude Code and MCP Inspector
 * launch it), sends bad arguments and misuse cases with a real MCP client, and
 * checks that every failure comes back as:
 *
 *   isError: true + { ok: false, error: { code, message, next_step, retryable } }
 *
 * It asserts each case, prints the exact input and returned payload, and writes:
 *   misuse.log          - the console log
 *   MISUSE_TEST_LOG.md  - the reviewable Pass/Fail table + raw exchanges
 *
 * Run: npm run test:misuse
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

/* -------------------------------------------------------------------------- */
/* Setup                                                                      */
/* -------------------------------------------------------------------------- */

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const startedAt = new Date().toISOString();

const logLines: string[] = [];
function log(line = ""): void {
  logLines.push(line);
  console.log(line);
}

log("Order Management MCP Server - misuse test log");
log(`Date:      ${startedAt}`);
log("Command:   npm run test:misuse   (tsx tests/misuse.ts)");
log("Transport: stdio, spawning: node --import tsx src/index.ts");
log("Client:    @modelcontextprotocol/client StdioClientTransport");
log("Contract:  every failure is isError=true + { ok:false, error:{ code, message, next_step, retryable } }");
log("Tools:     get_order, list_orders_by_customer, cancel_order");
log("");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", "src/index.ts"],
  cwd: projectRoot,
});

const client = new Client(
  { name: "order-misuse-test", version: "1.0.0" },
  { versionNegotiation: { mode: "auto" } },
);

/* -------------------------------------------------------------------------- */
/* MCP helpers                                                                */
/* -------------------------------------------------------------------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

interface Outcome {
  isError: boolean;
  payload: Json;
  rawText: string;
}

/** Call a tool over the wire and normalise the result (JSON parsed when possible). */
async function callTool(toolName: string, args: Record<string, unknown>): Promise<Outcome> {
  const result = await client.callTool({ name: toolName, arguments: args });
  const content = (result.content ?? []) as { type: string; text?: string }[];
  const rawText = content.find((block) => block.type === "text")?.text ?? "";
  let payload: Json = rawText;
  if (rawText !== "") {
    try {
      payload = JSON.parse(rawText);
    } catch {
      // Not JSON: keep the raw text so the failure is visible in the log.
    }
  }
  return { isError: result.isError === true, payload, rawText };
}

/** Compact, readable input label (long strings are shortened but their full length is shown). */
function displayInput(toolName: string, args: Record<string, unknown>): string {
  const shown: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" && value.length > 60) {
      shown[key] = `${value.slice(0, 12)}... (${value.length}-character string)`;
    } else {
      shown[key] = value;
    }
  }
  return `${toolName}(${JSON.stringify(shown)})`;
}

/**
 * A structured failure must be isError=true, ok=false, and carry all four
 * fields with the right types and no legacy field names.
 */
function assertStructuredError(
  outcome: Outcome,
  expected: { code: string; currentStatus?: string; cancellableStatuses?: readonly string[] },
): void {
  assert.equal(outcome.isError, true, "expected isError=true");
  assert.equal(
    typeof outcome.payload,
    "object",
    `expected a JSON envelope but got raw text: ${outcome.rawText}`,
  );
  assert.notEqual(outcome.payload, null, "expected a JSON object");
  assert.equal(outcome.payload.ok, false, "expected ok=false");
  const error = outcome.payload.error;
  assert.equal(typeof error, "object", "expected an error object");
  assert.equal(error.code, expected.code, `expected error code ${expected.code}`);
  assert.equal(typeof error.message, "string", "error.message must be a string");
  assert.ok(error.message.length > 0, "error.message must not be empty");
  assert.ok(error.message.length <= 400, "error.message must stay concise");
  assert.equal(typeof error.next_step, "string", "error.next_step must be a string");
  assert.ok(error.next_step.length > 0, "error.next_step must not be empty");
  assert.equal(typeof error.retryable, "boolean", "error.retryable must be a boolean");
  assert.equal(error.retryable, false, "misuse errors must not be retryable");
  assert.equal("retriable" in error, false, "legacy field 'retriable' must be absent");
  assert.equal("suggested_action" in error, false, "legacy field 'suggested_action' must be absent");

  if (expected.currentStatus !== undefined) {
    assert.equal(error.current_status, expected.currentStatus);
  } else {
    assert.equal("current_status" in error, false, "current_status only belongs on ORDER_NOT_CANCELLABLE");
  }
  if (expected.cancellableStatuses !== undefined) {
    assert.deepEqual(error.cancellable_statuses, expected.cancellableStatuses);
  } else {
    assert.equal(
      "cancellable_statuses" in error,
      false,
      "cancellable_statuses only belongs on ORDER_NOT_CANCELLABLE",
    );
  }
}

/** Verify a later read: a refused/duplicate call must not have changed the order. */
async function verifyStatus(orderId: string, expectedStatus: string): Promise<string> {
  const reread = await callTool("get_order", { order_id: orderId });
  assert.equal(reread.isError, false, `verification get_order ${orderId} should succeed`);
  assert.equal(
    reread.payload.order.status,
    expectedStatus,
    `${orderId} should still be ${expectedStatus} after the misuse case`,
  );
  return `verify: get_order({"order_id":"${orderId}"}) -> status=${reread.payload.order.status}`;
}

/* -------------------------------------------------------------------------- */
/* Cases                                                                      */
/* -------------------------------------------------------------------------- */

interface MisuseCase {
  id: string;
  title: string;
  tool: string;
  args: Record<string, unknown>;
  expected: string;
  /** Assert on the primary call; may make extra verification calls. */
  check: (outcome: Outcome) => Promise<string[] | void> | string[] | void;
}

const cancellable = ["pending", "processing"] as const;

const cases: MisuseCase[] = [
  /* ---------------------------- get_order ---------------------------- */
  {
    id: "M01",
    title: "get_order — missing required field (order_id)",
    tool: "get_order",
    args: {},
    expected: "isError=true, INVALID_INPUT, retryable=false; message names order_id; next_step explains how to call get_order",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /order_id/);
      assert.match(outcome.payload.error.next_step, /get_order/);
    },
  },
  {
    id: "M02",
    title: "get_order — wrong data type (order_id is a number)",
    tool: "get_order",
    args: { order_id: 1001 },
    expected: "isError=true, INVALID_INPUT; message says order_id must be a string",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /order_id/);
      assert.match(outcome.payload.error.message, /string/);
    },
  },
  {
    id: "M03",
    title: "get_order — unexpected extra field (debug)",
    tool: "get_order",
    args: { order_id: "ORD-1001", debug: true },
    expected: "isError=true, INVALID_INPUT; message reports the unrecognized key",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /Unrecognized key/);
      assert.match(outcome.payload.error.message, /debug/);
    },
  },
  {
    id: "M04",
    title: "get_order — wrong ID format ('123')",
    tool: "get_order",
    args: { order_id: "123" },
    expected: "isError=true, INVALID_ORDER_ID, retryable=false; next_step shows the ORD-1234 format",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_ORDER_ID" });
      assert.match(outcome.payload.error.next_step, /ORD-1234/);
    },
  },
  {
    id: "M05",
    title: "get_order — well-formed but unknown order (ORD-9999)",
    tool: "get_order",
    args: { order_id: "ORD-9999" },
    expected: "isError=true, ORDER_NOT_FOUND, retryable=false; next_step suggests confirming the ID or listing by customer",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "ORDER_NOT_FOUND" });
      assert.match(outcome.payload.error.next_step, /list_orders_by_customer/);
    },
  },
  {
    id: "M06",
    title: "get_order — oversized input (10,000-character order_id)",
    tool: "get_order",
    args: { order_id: "X".repeat(10000) },
    expected: "isError=true, INVALID_ORDER_ID; the error does not echo the whole 10,000-character input",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_ORDER_ID" });
      assert.ok(
        outcome.payload.error.message.length < 300,
        "oversized input must be shortened in the error message",
      );
      assert.match(outcome.payload.error.message, /10000 chars/);
    },
  },

  /* ---------------------- list_orders_by_customer --------------------- */
  {
    id: "M07",
    title: "list_orders_by_customer — missing required field (customer)",
    tool: "list_orders_by_customer",
    args: {},
    expected: "isError=true, INVALID_INPUT; message names customer",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /customer/);
    },
  },
  {
    id: "M08",
    title: "list_orders_by_customer — customer shorter than 2 characters ('a')",
    tool: "list_orders_by_customer",
    args: { customer: "a" },
    expected: "isError=true, INVALID_INPUT; message names customer",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /customer/);
    },
  },
  {
    id: "M09",
    title: "list_orders_by_customer — limit below range (0)",
    tool: "list_orders_by_customer",
    args: { customer: "Rahul", limit: 0 },
    expected: "isError=true, INVALID_INPUT; message names limit",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /limit/);
    },
  },
  {
    id: "M10",
    title: "list_orders_by_customer — limit of the wrong type (\"2\")",
    tool: "list_orders_by_customer",
    args: { customer: "Rahul", limit: "2" },
    expected: "isError=true, INVALID_INPUT; message names limit",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /limit/);
    },
  },
  {
    id: "M11",
    title: "list_orders_by_customer — unexpected extra field (status)",
    tool: "list_orders_by_customer",
    args: { customer: "Rahul", status: "pending" },
    expected: "isError=true, INVALID_INPUT; message reports the unrecognized key",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /Unrecognized key/);
      assert.match(outcome.payload.error.message, /status/);
    },
  },
  {
    id: "M12",
    title: "list_orders_by_customer — whitespace-only customer ('   ')",
    tool: "list_orders_by_customer",
    args: { customer: "   " },
    expected: "isError=true, INVALID_CUSTOMER, retryable=false; next_step asks for the customer's name",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_CUSTOMER" });
      assert.match(outcome.payload.error.next_step, /customer/i);
    },
  },

  /* ---------------------------- cancel_order -------------------------- */
  {
    id: "M13",
    title: "cancel_order — missing required field (order_id)",
    tool: "cancel_order",
    args: {},
    expected: "isError=true, INVALID_INPUT; message names order_id",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /order_id/);
    },
  },
  {
    id: "M14",
    title: "cancel_order — wrong data type (order_id is a number)",
    tool: "cancel_order",
    args: { order_id: 1002 },
    expected: "isError=true, INVALID_INPUT; message says order_id must be a string",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /order_id/);
      assert.match(outcome.payload.error.message, /string/);
    },
  },
  {
    id: "M15",
    title: "cancel_order — unexpected extra field (new_status)",
    tool: "cancel_order",
    args: { order_id: "ORD-1006", new_status: "cancelled" },
    expected: "isError=true, INVALID_INPUT; message reports the unrecognized key",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /Unrecognized key/);
      assert.match(outcome.payload.error.message, /new_status/);
    },
  },
  {
    id: "M16",
    title: "cancel_order — wrong ID format ('123')",
    tool: "cancel_order",
    args: { order_id: "123" },
    expected: "isError=true, INVALID_ORDER_ID, retryable=false",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_ORDER_ID" });
      assert.match(outcome.payload.error.next_step, /ORD-1234/);
    },
  },
  {
    id: "M17",
    title: "cancel_order — well-formed but unknown order (ORD-9999)",
    tool: "cancel_order",
    args: { order_id: "ORD-9999" },
    expected: "isError=true, ORDER_NOT_FOUND, retryable=false",
    check: (outcome) => {
      assertStructuredError(outcome, { code: "ORDER_NOT_FOUND" });
    },
  },
  {
    id: "M18",
    title: "cancel_order — order already shipped (ORD-1001)",
    tool: "cancel_order",
    args: { order_id: "ORD-1001" },
    expected: "isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=shipped, cancellable_statuses=[pending, processing]; order stays shipped",
    check: async (outcome) => {
      assertStructuredError(outcome, {
        code: "ORDER_NOT_CANCELLABLE",
        currentStatus: "shipped",
        cancellableStatuses: cancellable,
      });
      assert.match(outcome.payload.error.message, /shipped/);
      assert.match(outcome.payload.error.message, /No change was made/);
      return [await verifyStatus("ORD-1001", "shipped")];
    },
  },
  {
    id: "M19",
    title: "cancel_order — order already delivered (ORD-1003)",
    tool: "cancel_order",
    args: { order_id: "ORD-1003" },
    expected: "isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=delivered; order stays delivered",
    check: async (outcome) => {
      assertStructuredError(outcome, {
        code: "ORDER_NOT_CANCELLABLE",
        currentStatus: "delivered",
        cancellableStatuses: cancellable,
      });
      return [await verifyStatus("ORD-1003", "delivered")];
    },
  },
  {
    id: "M20",
    title: "cancel_order — order already cancelled (ORD-1008)",
    tool: "cancel_order",
    args: { order_id: "ORD-1008" },
    expected: "isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; message says already cancelled",
    check: async (outcome) => {
      assertStructuredError(outcome, {
        code: "ORDER_NOT_CANCELLABLE",
        currentStatus: "cancelled",
        cancellableStatuses: cancellable,
      });
      assert.match(outcome.payload.error.message, /already cancelled/);
      return [await verifyStatus("ORD-1008", "cancelled")];
    },
  },
  {
    id: "M21",
    title: "cancel_order — valid cancellation with idempotency_key (ORD-1002, key misuse-cancel-1002)",
    tool: "cancel_order",
    args: { order_id: "ORD-1002", idempotency_key: "misuse-cancel-1002" },
    expected: "isError=false, ok=true, previous_status=pending, new_status=cancelled, no idempotent_replay on first call",
    check: async (outcome) => {
      assert.equal(outcome.isError, false);
      assert.equal(outcome.payload.ok, true);
      assert.equal(outcome.payload.order_id, "ORD-1002");
      assert.equal(outcome.payload.previous_status, "pending");
      assert.equal(outcome.payload.new_status, "cancelled");
      assert.equal(outcome.payload.order.status, "cancelled");
      assert.equal(outcome.payload.idempotent_replay, undefined);
      return [await verifyStatus("ORD-1002", "cancelled")];
    },
  },
  {
    id: "M22",
    title: "cancel_order — duplicate request: same order + same idempotency_key again",
    tool: "cancel_order",
    args: { order_id: "ORD-1002", idempotency_key: "misuse-cancel-1002" },
    expected: "isError=false, ok=true, same original success replayed (previous_status=pending, new_status=cancelled), idempotent_replay=true, no second change",
    check: async (outcome) => {
      assert.equal(outcome.isError, false);
      assert.equal(outcome.payload.ok, true);
      assert.equal(outcome.payload.order_id, "ORD-1002");
      assert.equal(outcome.payload.previous_status, "pending");
      assert.equal(outcome.payload.new_status, "cancelled");
      assert.equal(outcome.payload.order.status, "cancelled");
      assert.equal(outcome.payload.idempotent_replay, true);
      return [await verifyStatus("ORD-1002", "cancelled")];
    },
  },
  {
    id: "M23",
    title: "cancel_order — same idempotency_key reused for a different order (ORD-1004)",
    tool: "cancel_order",
    args: { order_id: "ORD-1004", idempotency_key: "misuse-cancel-1002" },
    expected: "isError=true, IDEMPOTENCY_KEY_CONFLICT, retryable=false; ORD-1004 is left processing",
    check: async (outcome) => {
      assertStructuredError(outcome, { code: "IDEMPOTENCY_KEY_CONFLICT" });
      assert.match(outcome.payload.error.next_step, /ORD-1002/);
      assert.match(outcome.payload.error.next_step, /ORD-1004/);
      return [await verifyStatus("ORD-1004", "processing")];
    },
  },
  {
    id: "M24",
    title: "cancel_order — whitespace-only idempotency_key ('   ')",
    tool: "cancel_order",
    args: { order_id: "ORD-1006", idempotency_key: "   " },
    expected: "isError=true, INVALID_INPUT; ORD-1006 is left shipped",
    check: async (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /idempotency_key/);
      return [await verifyStatus("ORD-1006", "shipped")];
    },
  },
  {
    id: "M25",
    title: "cancel_order — empty idempotency_key ('')",
    tool: "cancel_order",
    args: { order_id: "ORD-1006", idempotency_key: "" },
    expected: "isError=true, INVALID_INPUT; ORD-1006 is left shipped",
    check: async (outcome) => {
      assertStructuredError(outcome, { code: "INVALID_INPUT" });
      assert.match(outcome.payload.error.message, /idempotency_key/);
      return [await verifyStatus("ORD-1006", "shipped")];
    },
  },
  {
    id: "M26",
    title: "cancel_order — already cancelled order with a new idempotency_key (ORD-1002)",
    tool: "cancel_order",
    args: { order_id: "ORD-1002", idempotency_key: "misuse-cancel-1002-new" },
    expected: "isError=true, ORDER_NOT_CANCELLABLE, retryable=false, current_status=cancelled; only the original key replays",
    check: async (outcome) => {
      assertStructuredError(outcome, {
        code: "ORDER_NOT_CANCELLABLE",
        currentStatus: "cancelled",
        cancellableStatuses: cancellable,
      });
      assert.match(outcome.payload.error.message, /already cancelled/);
      return [await verifyStatus("ORD-1002", "cancelled")];
    },
  },
];

/* -------------------------------------------------------------------------- */
/* Runner                                                                     */
/* -------------------------------------------------------------------------- */

interface Row {
  id: string;
  title: string;
  input: string;
  expected: string;
  actual: string;
  status: "PASS" | "FAIL";
  extra: string[];
  failure?: string;
}

const rows: Row[] = [];
let passed = 0;

try {
  await client.connect(transport);

  for (const item of cases) {
    const input = displayInput(item.tool, item.args);
    log(`== ${item.id} ${item.title} ==`);
    log(`      input:    ${input}`);
    log(`      expected: ${item.expected}`);

    let outcome: Outcome | undefined;
    let extra: string[] = [];
    let failure: string | undefined;

    try {
      outcome = await callTool(item.tool, item.args);
      const result = await item.check(outcome);
      if (Array.isArray(result)) extra = result;
      passed += 1;
      log("PASS");
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      log(`FAIL  ${failure.split("\n").slice(0, 6).join("\n      ")}`);
    }

    log(`      isError:  ${outcome ? outcome.isError : "(no response)"}`);
    log(`      returned: ${outcome ? outcome.rawText : "(no response)"}`);
    for (const line of extra) log(`      ${line}`);
    log("");

    rows.push({
      id: item.id,
      title: item.title,
      input,
      expected: item.expected,
      actual: outcome ? outcome.rawText : "(no response)",
      status: failure === undefined ? "PASS" : "FAIL",
      extra,
      failure,
    });
  }
} finally {
  await client.close();
}

const failed = rows.length - passed;
const summary = `RESULT ${passed}/${cases.length} misuse cases passed, ${failed} failed`;
log(summary);

/* -------------------------------------------------------------------------- */
/* Write misuse.log + MISUSE_TEST_LOG.md                                      */
/* -------------------------------------------------------------------------- */

fs.writeFileSync(path.join(projectRoot, "misuse.log"), `${logLines.join("\n")}\n`, "utf8");

function md(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function code(text: string): string {
  return `\`${md(text).replace(/`/g, "'")}\``;
}

const markdown: string[] = [];
markdown.push("# Misuse Test Log — Order Management MCP Server");
markdown.push("");
markdown.push(`- **Date:** ${startedAt}`);
markdown.push("- **Command:** `npm run test:misuse` (`tsx tests/misuse.ts`)");
markdown.push("- **Transport:** stdio, spawning the real server (`node --import tsx src/index.ts`)");
markdown.push("- **Client:** `@modelcontextprotocol/client` (`StdioClientTransport`)");
markdown.push(`- **Result:** **${passed}/${cases.length} misuse cases passed** (${failed} failed)`);
markdown.push("");
markdown.push("Every case calls the real server the same way Claude Code does. Each failure is returned as an");
markdown.push("MCP tool result with `isError: true` and one JSON text block:");
markdown.push("");
markdown.push("```json");
markdown.push('{ "ok": false, "error": { "code": "...", "message": "...", "next_step": "...", "retryable": false } }');
markdown.push("```");
markdown.push("");
markdown.push("`retryable` is `false` for every misuse case below. `current_status` and `cancellable_statuses`");
markdown.push("appear only on `ORDER_NOT_CANCELLABLE`. Unknown IDs and unsafe inputs leave the stored orders unchanged");
markdown.push("(each business refusal is followed by a `get_order` verification call).");
markdown.push("");
markdown.push("## Summary");
markdown.push("");
markdown.push("| # | Test | Input | Expected behavior | Actual result | Status |");
markdown.push("|---|---|---|---|---|---|");
for (const row of rows) {
  const actual = row.failure === undefined
    ? code(row.actual)
    : `${code(row.actual)}<br>**Assertion failed:** ${md(row.failure)}`;
  markdown.push(
    `| ${row.id} | ${md(row.title)} | ${code(row.input)} | ${md(row.expected)} | ${actual} | **${row.status}** |`,
  );
}
markdown.push("");
markdown.push("## Raw exchanges (input and returned payload)");
markdown.push("");
for (const row of rows) {
  markdown.push(`### ${row.id} — ${row.title} — ${row.status}`);
  markdown.push("");
  markdown.push(`- **Input:** ${code(row.input)}`);
  markdown.push(`- **Expected behavior:** ${row.expected}`);
  markdown.push("- **Returned (`isError: true` for failures, `false` for the cancellation cases):**");
  markdown.push("");
  markdown.push("```json");
  markdown.push(row.actual);
  markdown.push("```");
  markdown.push("");
  if (row.extra.length > 0) {
    for (const line of row.extra) markdown.push(`- ${line}`);
    markdown.push("");
  }
  if (row.failure !== undefined) {
    markdown.push(`- **Assertion failure:** ${row.failure}`);
    markdown.push("");
  }
}
markdown.push("## Not applicable to this sample server");
markdown.push("");
markdown.push("These cases from the reading list are documented as N/A rather than tested, because the server has no");
markdown.push("login/ownership layer, no inventory and no external dependency:");
markdown.push("");
markdown.push("| Case | Status | Why |");
markdown.push("|---|---|---|");
markdown.push(
  "| Unauthorized — accessing another user's order | N/A | The sample server has no login, user identity or ownership model, so there is no \"current user\" to check an order against. A mock check would not be a real authorization boundary. |",
);
markdown.push(
  "| Product with zero stock | N/A | Orders have no inventory or stock field and there is no product catalog, so there is no stock check to fail. |",
);
markdown.push(
  "| Service timeout | N/A | All data is in memory and every operation is synchronous; there is no external service or database that can time out. Unexpected exceptions are caught per handler and returned as `INTERNAL_ERROR` with `retryable: true`. |",
);
markdown.push(
  "| Malformed raw JSON / oversized message body | Outside the tools | Invalid raw JSON-RPC is rejected by the MCP protocol/SDK before any tool runs. Oversized field input is covered by M06: a 10,000-character `order_id` returns `INVALID_ORDER_ID` with the echo shortened to `XXXX... (10000 chars)`. |",
);
markdown.push("");
markdown.push("## Error codes exercised");
markdown.push("");
markdown.push("| Code | Layer | Cases |");
markdown.push("|---|---|---|");
markdown.push("| `INVALID_INPUT` | schema validation (wrapped by `server.ts`), plus service-level key checks | M01–M03, M07–M11, M13–M15, M24, M25 |");
markdown.push("| `INVALID_ORDER_ID` | service | M04, M06, M16 |");
markdown.push("| `ORDER_NOT_FOUND` | service | M05, M17 |");
markdown.push("| `INVALID_CUSTOMER` | service | M12 |");
markdown.push("| `ORDER_NOT_CANCELLABLE` | service | M18–M20, M26 |");
markdown.push("| `IDEMPOTENCY_KEY_CONFLICT` | service | M23 |");
markdown.push("");
markdown.push("The full raw console output is in [`misuse.log`](./misuse.log).");
markdown.push("");

fs.writeFileSync(path.join(projectRoot, "MISUSE_TEST_LOG.md"), `${markdown.join("\n")}\n`, "utf8");

if (failed > 0) {
  log(`Failed cases: ${rows.filter((row) => row.status === "FAIL").map((row) => row.id).join(", ")}`);
  process.exitCode = 1;
}
