import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cancelOrder } from "../services/order-service.js";
import { IDEMPOTENCY_KEY_MAX_LENGTH } from "../types/order.js";
import { internalErrorResponse, toToolResponse } from "./tool-utils.js";

export const CANCEL_ORDER_DESCRIPTION = [
  "Cancel an existing order by moving its status to cancelled; only pending or processing orders can be cancelled.",
  "Use this when the user explicitly asks to cancel an order and gives its order ID (for example ORD-1002); call get_order first if you are unsure of the order's ID or current status.",
  "Do not use this to read an order (use get_order), to find a customer's orders (use list_orders_by_customer), or to make any change other than cancelling - shipped, delivered and already cancelled orders cannot be cancelled and cancellation cannot be undone.",
  `Inputs: order_id (required) a string in the form ORD-1234 (for example ORD-1002); case and surrounding spaces are ignored. idempotency_key (optional) a string of 1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters (not only whitespace) for safe retries: repeat the same order_id with the same key to get the original success result back without cancelling twice, while reusing the key for a different order is refused.`,
  'Returns on success: { ok: true, order_id, previous_status, new_status: "cancelled", order } plus idempotent_replay: true when the call replayed a stored idempotency_key result.',
  "Returns on failure (isError: true): { ok: false, error: { code, message, next_step, retryable, current_status?, cancellable_statuses? } } where code is INVALID_ORDER_ID, ORDER_NOT_FOUND, ORDER_NOT_CANCELLABLE, IDEMPOTENCY_KEY_CONFLICT or INVALID_INPUT; a non-cancellable order is left unchanged and the error states its current_status.",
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
        idempotency_key: z
          .string()
          .min(1)
          .max(IDEMPOTENCY_KEY_MAX_LENGTH)
          .optional()
          .describe(
            `Optional key for safe retries (1-${IDEMPOTENCY_KEY_MAX_LENGTH} characters, not only whitespace). Repeating the same order_id with the same key returns the original result without cancelling twice.`,
          ),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        // Cancelling changes state at most once: a repeat leaves the order
        // cancelled, and with the same idempotency_key it replays the original result.
        idempotentHint: true,
      },
    },
    async ({ order_id, idempotency_key }) => {
      try {
        return toToolResponse(cancelOrder(order_id, idempotency_key));
      } catch (error) {
        return internalErrorResponse("cancel_order", error);
      }
    },
  );
}
