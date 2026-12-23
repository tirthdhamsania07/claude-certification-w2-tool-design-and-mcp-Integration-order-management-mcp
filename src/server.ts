import { McpServer } from "@modelcontextprotocol/server";
import { registerCancelOrderTool } from "./tools/cancel-order.js";
import { registerGetOrderTool } from "./tools/get-order.js";
import { registerListOrdersByCustomerTool } from "./tools/list-orders-by-customer.js";
import { errorResponse, validationErrorResponse } from "./tools/tool-utils.js";

export const SERVER_NAME = "order-management-mcp";
export const SERVER_VERSION = "1.1.0";

/**
 * `createToolError` is private in the SDK's TypeScript types, but the SDK calls
 * it on the instance for every error it produces itself (schema validation
 * happens before our handler runs). We only use this narrow shape to replace it
 * on our own instance.
 */
interface ToolErrorHook {
  createToolError(errorMessage: string): unknown;
}

/**
 * Build a fresh MCP server with all three order tools registered:
 * get_order, list_orders_by_customer and cancel_order.
 *
 * Kept separate from index.ts so tests can build a server without starting
 * the stdio transport, and so the same factory can be served over HTTP.
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  // The SDK reports input-schema rejections (missing field, wrong type, extra
  // field, out-of-range limit) as plain text through this hook. Return the
  // same structured JSON envelope as every business error instead.
  const hooked = server as unknown as ToolErrorHook;
  hooked.createToolError = (errorMessage: string) => {
    if (errorMessage.startsWith("Input validation error:")) {
      return validationErrorResponse(errorMessage);
    }
    console.error("[order-management-mcp] unexpected SDK tool error:", errorMessage);
    return errorResponse({
      code: "INTERNAL_ERROR",
      message: "The tool call failed unexpectedly.",
      next_step:
        "Retry the same call once. If it fails again, tell the user the server hit an internal error.",
      retryable: true,
    });
  };

  registerGetOrderTool(server);
  registerListOrdersByCustomerTool(server);
  registerCancelOrderTool(server);

  return server;
}
