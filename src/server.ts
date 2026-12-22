import { McpServer } from "@modelcontextprotocol/server";
import { registerCancelOrderTool } from "./tools/cancel-order.js";
import { registerGetOrderTool } from "./tools/get-order.js";
import { registerListOrdersByCustomerTool } from "./tools/list-orders-by-customer.js";

export const SERVER_NAME = "order-management-mcp";
export const SERVER_VERSION = "1.0.0";

/**
 * Build a fresh MCP server with all three order tools registered:
 * get_order, list_orders_by_customer and cancel_order.
 *
 * Kept separate from index.ts so tests can build a server without starting
 * the stdio transport, and so the same factory could be served over HTTP later.
 */
export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  registerGetOrderTool(server);
  registerListOrdersByCustomerTool(server);
  registerCancelOrderTool(server);

  return server;
}
