import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { getOrder } from "../services/order-service.js";
import { internalErrorResponse, toToolResponse } from "./tool-utils.js";

/**
 * Description rules for the certification exam:
 *   1. First line: what it does (one sentence).
 *   2. "Use this when ..." - the trigger.
 *   3. "Do not use this for ..." - the boundary against the other two tools.
 *   4. Inputs: type + meaning + example.
 *   5. What it returns, including the failure shape.
 */
export const GET_ORDER_DESCRIPTION = [
  "Get one order's full details (customer, product, quantity, total and current status) by its unique order ID.",
  "Use this when the user gives an order ID such as ORD-1001 and wants to see, confirm or check that order's details or status.",
  "Do not use this to find a customer's orders (use list_orders_by_customer) and do not use it to cancel an order (use cancel_order).",
  "Input: order_id, a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored.",
  "Returns on success: { ok: true, order: { order_id, customer, product, quantity, status, total } }.",
  "Returns on failure (isError: true): { ok: false, error: { code, message, next_step, retryable } } where code is INVALID_ORDER_ID or ORDER_NOT_FOUND; a missing order_id, a wrong type or an unknown extra field is rejected with code INVALID_INPUT.",
].join(" ");

export function registerGetOrderTool(server: McpServer): void {
  server.registerTool(
    "get_order",
    {
      title: "Get order",
      description: GET_ORDER_DESCRIPTION,
      inputSchema: z.strictObject({
        order_id: z
          .string()
          .describe("Order ID in the form ORD-1234, for example ORD-1001."),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ order_id }) => {
      try {
        return toToolResponse(getOrder(order_id));
      } catch (error) {
        return internalErrorResponse("get_order", error);
      }
    },
  );
}
