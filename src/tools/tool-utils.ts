import type { ToolResult } from "../types/order.js";

/**
 * Shape of a tool result as the MCP SDK expects it.
 * The index signature matches the SDK's open result type (`{ [x: string]: unknown }`).
 */
export interface ToolResponse {
  [x: string]: unknown;
  content: { type: "text"; text: string }[];
  isError?: boolean;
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
  const result = {
    ok: false,
    error: {
      code: "INTERNAL_ERROR",
      retriable: true,
      message: `The ${toolName} tool failed unexpectedly.`,
      suggested_action:
        "Retry the same call once. If it fails again, tell the user the server hit an internal error and name the tool.",
    },
  };
  return { content: [{ type: "text", text: JSON.stringify(result) }], isError: true };
}
