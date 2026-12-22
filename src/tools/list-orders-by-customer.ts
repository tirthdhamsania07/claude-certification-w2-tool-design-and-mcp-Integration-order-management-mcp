import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { listOrdersByCustomer } from "../services/order-service.js";
import {
  CUSTOMER_MIN_LENGTH,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
} from "../types/order.js";
import { internalErrorResponse, toToolResponse } from "./tool-utils.js";

export const LIST_ORDERS_BY_CUSTOMER_DESCRIPTION = [
  "List the orders belonging to a customer, matched by customer name (case-insensitive, partial name allowed), with a bounded page size.",
  "Use this when the user names a customer and wants to see that customer's orders, or does not know an order ID and needs to find one from the customer's name.",
  "Do not use this when the user already has an order ID (use get_order) and do not use it to cancel an order (use cancel_order).",
  `Inputs: customer (required) the customer's name or part of it, at least ${CUSTOMER_MIN_LENGTH} characters, for example Rahul or Ra; limit (optional) a whole number from ${LIMIT_MIN} to ${LIMIT_MAX}, default ${LIMIT_DEFAULT}, the maximum number of orders returned.`,
  "Returns on success: { ok: true, customer, orders: [...], count, total_matching, truncated }; no matching customer is still a success with orders: [] and count 0.",
  "Returns on failure (isError: true): { ok: false, error: { code, retriable, message, suggested_action } } where code is INVALID_CUSTOMER or INVALID_LIMIT; a customer shorter than 2 characters, a missing customer, an unknown extra field or a limit outside 1-50 is rejected by input validation before the tool runs.",
].join(" ");

export function registerListOrdersByCustomerTool(server: McpServer): void {
  server.registerTool(
    "list_orders_by_customer",
    {
      title: "List orders by customer",
      description: LIST_ORDERS_BY_CUSTOMER_DESCRIPTION,
      inputSchema: z.strictObject({
        customer: z
          .string()
          .min(CUSTOMER_MIN_LENGTH)
          .describe(
            `Customer name or part of it, at least ${CUSTOMER_MIN_LENGTH} characters, for example Rahul or Ra. Matching ignores case and surrounding spaces.`,
          ),
        limit: z
          .number()
          .int()
          .min(LIMIT_MIN)
          .max(LIMIT_MAX)
          .default(LIMIT_DEFAULT)
          .describe(
            `Maximum number of orders to return, a whole number from ${LIMIT_MIN} to ${LIMIT_MAX}. Defaults to ${LIMIT_DEFAULT}.`,
          ),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ customer, limit }) => {
      try {
        return toToolResponse(listOrdersByCustomer({ customer, limit }));
      } catch (error) {
        return internalErrorResponse("list_orders_by_customer", error);
      }
    },
  );
}
