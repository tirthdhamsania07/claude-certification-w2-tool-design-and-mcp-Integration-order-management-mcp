import type { ToolError, ToolResult } from "../types/order.js";

/**
 * Shape of a tool result as the MCP SDK expects it.
 * The index signature matches the SDK's open result type (`{ [x: string]: unknown }`).
 */
export interface ToolResponse {
  [x: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

/** Wrap a ToolError in an MCP error result (isError: true + JSON text). */
export function errorResponse(error: ToolError): ToolResponse {
  return {
    content: [{ type: "text", text: JSON.stringify({ ok: false, error }) }],
    isError: true,
  };
}

/**
 * Convert a service envelope into an MCP tool result.
 *
 * - The JSON text is always the same envelope ({ ok: true, ... } or { ok: false, error }).
 * - isError is true only for real failures, so the model can tell a failed
 *   call from a successful call that simply found nothing.
 */
export function toToolResponse(result: ToolResult<object>): ToolResponse {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    isError: !result.ok,
  };
}

/**
 * Last line of defence: if a handler throws unexpectedly, return a safe,
 * structured error instead of crashing the server or leaking a stack trace.
 */
export function internalErrorResponse(toolName: string, error: unknown): ToolResponse {
  console.error(`[${toolName}] unexpected error:`, error);
  return errorResponse({
    code: "INTERNAL_ERROR",
    message: `The ${toolName} tool failed unexpectedly.`,
    next_step:
      "Retry the same call once. If it fails again, tell the user the server hit an internal error and name the tool.",
    retryable: true,
  });
}

/** What the model should do after the SDK rejects its arguments for a tool. */
const SCHEMA_NEXT_STEP: Readonly<Record<string, string>> = {
  get_order:
    "Call get_order again with order_id as a string in the form ORD-1234, for example ORD-1001.",
  list_orders_by_customer:
    "Call list_orders_by_customer again with customer (a string of at least 2 characters) and an optional whole-number limit from 1 to 50.",
  cancel_order:
    "Call cancel_order again with order_id as a string in the form ORD-1234 (for example ORD-1002) and an optional idempotency_key string of 1-200 characters.",
};

const DEFAULT_SCHEMA_NEXT_STEP =
  "Call the tool again with arguments that match its input schema: include every required field with the right type and no unknown fields.";

/**
 * The MCP SDK validates the declared input schema before the handler runs and
 * normally reports failures as plain text ("Input validation error: ...").
 * Convert those into the same structured error envelope every tool uses, so a
 * missing field, wrong type or unknown field is just as machine-readable as a
 * business error.
 */
export function validationErrorResponse(rawMessage: string): ToolResponse {
  const match = /^Input validation error: Invalid arguments for tool ([^\s:]+): ([\s\S]+)$/.exec(
    rawMessage,
  );
  if (match === null) {
    return errorResponse({
      code: "INVALID_INPUT",
      message: rawMessage.replace(/^Input validation error:\s*/, "") || "Invalid arguments.",
      next_step: DEFAULT_SCHEMA_NEXT_STEP,
      retryable: false,
    });
  }

  const toolName = match[1] ?? "unknown";
  const details = (match[2] ?? "").trim();
  return errorResponse({
    code: "INVALID_INPUT",
    message: `Invalid arguments for ${toolName}: ${details}`,
    next_step: SCHEMA_NEXT_STEP[toolName] ?? DEFAULT_SCHEMA_NEXT_STEP,
    retryable: false,
  });
}
