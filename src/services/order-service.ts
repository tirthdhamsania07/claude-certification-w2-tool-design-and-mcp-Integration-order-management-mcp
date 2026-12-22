import { orders } from "../data/orders.js";
import {
  CANCELLABLE_STATUSES,
  CUSTOMER_MIN_LENGTH,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  ORDER_ID_PATTERN,
  type ErrorCode,
  type Order,
  type OrderStatus,
  type ToolError,
  type ToolResult,
} from "../types/order.js";

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function fail(
  code: ErrorCode,
  message: string,
  suggested_action: string,
  extra?: { current_status: OrderStatus; cancellable_statuses: readonly typeof CANCELLABLE_STATUSES[number][] },
): { ok: false; error: ToolError } {
  const error: ToolError = { code, retriable: false, message, suggested_action };
  if (extra !== undefined) {
    error.current_status = extra.current_status;
    error.cancellable_statuses = extra.cancellable_statuses;
  }
  return { ok: false, error };
}

/** Models sometimes send " ord-1001 " or lowercase; fix that before validating. */
function normaliseOrderId(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Compare names ignoring case, extra spaces and surrounding whitespace. */
function normaliseCustomer(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Return a copy so callers cannot mutate the in-memory store by accident. */
function copy(order: Order): Order {
  return { ...order };
}

function invalidOrderId(raw: string): { ok: false; error: ToolError } {
  return fail(
    "INVALID_ORDER_ID",
    `Order ID "${raw}" is not valid.`,
    "Use an order ID in the form ORD-1234, for example ORD-1001. Call list_orders_by_customer if you do not know the order ID.",
  );
}

function orderNotFound(orderId: string): { ok: false; error: ToolError } {
  return fail(
    "ORDER_NOT_FOUND",
    `No order found with ID ${orderId}.`,
    "Ask the user to confirm the order ID, or call list_orders_by_customer with the customer's name to see their orders.",
  );
}

/* -------------------------------------------------------------------------- */
/* Business operations                                                         */
/* -------------------------------------------------------------------------- */

/** Fetch one order by ID. */
export function getOrder(
  rawOrderId: string,
): ToolResult<{ order: Order }> {
  const orderId = normaliseOrderId(rawOrderId);
  if (!ORDER_ID_PATTERN.test(orderId)) {
    return invalidOrderId(rawOrderId);
  }

  const order = orders.find((candidate) => candidate.order_id === orderId);
  if (!order) {
    return orderNotFound(orderId);
  }

  return { ok: true, order: copy(order) };
}

export interface ListOrdersByCustomerInput {
  /** Customer name (or part of it). Typed as string so the service can validate it itself. */
  customer: string;
  /** Maximum number of orders to return (1-50, default 10). */
  limit?: number;
}

/**
 * List every order belonging to a customer.
 *
 * The match is case-insensitive and partial: the query must contain at least
 * CUSTOMER_MIN_LENGTH non-whitespace characters, and any order whose customer
 * name contains the query (ignoring case) is returned.
 */
export function listOrdersByCustomer(
  input: ListOrdersByCustomerInput,
): ToolResult<{ customer: string; orders: Order[]; count: number; total_matching: number; truncated: boolean }> {
  const query = normaliseCustomer(typeof input.customer === "string" ? input.customer : "");
  if (query.replace(/\s+/g, "").length < CUSTOMER_MIN_LENGTH) {
    return fail(
      "INVALID_CUSTOMER",
      `Customer name "${String(input.customer ?? "")}" is too short to search with.`,
      `Ask the user for the customer's name (at least ${CUSTOMER_MIN_LENGTH} characters) and call list_orders_by_customer again.`,
    );
  }

  const limit = input.limit ?? LIMIT_DEFAULT;
  if (!Number.isInteger(limit) || limit < LIMIT_MIN || limit > LIMIT_MAX) {
    return fail(
      "INVALID_LIMIT",
      `limit must be a whole number between ${LIMIT_MIN} and ${LIMIT_MAX}; received ${String(input.limit)}.`,
      `Call list_orders_by_customer again with limit between ${LIMIT_MIN} and ${LIMIT_MAX} (default ${LIMIT_DEFAULT}).`,
    );
  }

  const matching = orders.filter((candidate) =>
    candidate.customer.toLowerCase().includes(query),
  );
  const page = matching.slice(0, limit).map(copy);

  return {
    ok: true,
    customer: input.customer.trim(),
    orders: page,
    count: page.length,
    total_matching: matching.length,
    truncated: matching.length > page.length,
  };
}

/**
 * Cancel an order. Only orders in a cancellable status (pending or processing)
 * can be cancelled; the change is kept in memory for the life of the process.
 */
export function cancelOrder(
  rawOrderId: string,
): ToolResult<{
  order_id: string;
  previous_status: Order["status"];
  new_status: "cancelled";
  order: Order;
}> {
  const orderId = normaliseOrderId(rawOrderId);
  if (!ORDER_ID_PATTERN.test(orderId)) {
    return invalidOrderId(rawOrderId);
  }

  const order = orders.find((candidate) => candidate.order_id === orderId);
  if (!order) {
    return orderNotFound(orderId);
  }

  const isCancellable = (CANCELLABLE_STATUSES as readonly string[]).includes(order.status);
  if (!isCancellable) {
    const message =
      order.status === "cancelled"
        ? `Order ${orderId} is already cancelled. No change was made.`
        : `Order ${orderId} is ${order.status} and can no longer be cancelled. No change was made.`;
    const suggested_action =
      order.status === "cancelled"
        ? "Do not retry; tell the user the order is already cancelled."
        : `Do not retry this cancellation. Tell the user the order is already ${order.status} and only ${CANCELLABLE_STATUSES.join(" or ")} orders can be cancelled.`;
    return fail("ORDER_NOT_CANCELLABLE", message, suggested_action, {
      current_status: order.status,
      cancellable_statuses: CANCELLABLE_STATUSES,
    });
  }

  const previousStatus = order.status;
  order.status = "cancelled";

  return {
    ok: true,
    order_id: orderId,
    previous_status: previousStatus,
    new_status: "cancelled",
    order: copy(order),
  };
}
