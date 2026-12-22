import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cancelOrder } from "../services/order-service.js";
import { internalErrorResponse, toToolResponse } from "./tool-utils.js";

export const CANCEL_ORDER_DESCRIPTION = [
  "Cancel an existing order by moving its status to cancelled; only pending or processing orders can be cancelled.",
  "Use this when the user explicitly asks to cancel an order and gives its order ID (for example ORD-1002); call get_order first if you are unsure of the order's ID or current status.",
  "Do not use this to read an order (use get_order), to find a customer's orders (use list_orders_by_customer), or to make any change other than cancelling - shipped, delivered and already cancelled orders cannot be cancelled and cancellation cannot be undone.",
  "Input: order_id, a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored.",
  "Returns on success: { ok: true, order_id, previous_status, new_status: \"cancelled\", order }.",
  "Returns on failure (isError: true): { ok: false, error: { code, retriable, message, suggested_action, current_status?, cancellable_statuses? } } where code is INVALID_ORDER_ID, ORDER_NOT_FOUND or ORDER_NOT_CANCELLABLE; a non-cancellable order is left unchanged and the error states its current_status.",
].join(" ");

export function registerCancelOrderTool(server: McpServer): void {
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: CANCEL_ORDER_DESCRIPTION,
      inputSchema: z.strictObject({
        order_id: z
          .string()
          .describe("Order ID of the order to cancel, in the form ORD-1234, for example ORD-1002."),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    async ({ order_id }) => {
      try {
        return toToolResponse(cancelOrder(order_id));
      } catch (error) {
        return internalErrorResponse("cancel_order", error);
      }
    },
  );
}
