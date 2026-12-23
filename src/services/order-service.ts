import { orders } from "../data/orders.js";
import {
  CANCELLABLE_STATUSES,
  CUSTOMER_MIN_LENGTH,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  ORDER_ID_PATTERN,
  type CancellableStatus,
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
  next_step: string,
  extra?: {
    current_status: OrderStatus;
    cancellable_statuses: readonly CancellableStatus[];
  },
): { ok: false; error: ToolError } {
  const error: ToolError = { code, message, next_step, retryable: false };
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

/**
 * Shorten values echoed back in error messages so an oversized input cannot
 * turn into an oversized response (or clutter the model's context).
 */
function preview(value: string, max = 40): string {
  return value.length <= max ? value : `${value.slice(0, max)}... (${value.length} chars)`;
}

function invalidOrderId(raw: string): { ok: false; error: ToolError } {
  return fail(
    "INVALID_ORDER_ID",
    `Order ID ${JSON.stringify(preview(raw))} is not valid.`,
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
): ToolResult<{
  customer: string;
  orders: Order[];
  count: number;
  total_matching: number;
  truncated: boolean;
}> {
  const query = normaliseCustomer(typeof input.customer === "string" ? input.customer : "");
  if (query.replace(/\s+/g, "").length < CUSTOMER_MIN_LENGTH) {
    return fail(
      "INVALID_CUSTOMER",
      `Customer name ${JSON.stringify(preview(String(input.customer ?? "")))} is too short to search with.`,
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

export interface CancelOrderResult {
  order_id: string;
  previous_status: OrderStatus;
  new_status: "cancelled";
  order: Order;
  /** Present only when this call replayed the result stored for an idempotency_key. */
  idempotent_replay?: boolean;
}

type StoredCancelResult = { ok: true } & Omit<CancelOrderResult, "idempotent_replay">;

interface StoredCancellation {
  order_id: string;
  result: StoredCancelResult;
}

/**
 * Results of successful cancellations that were made with an idempotency key.
 * Lives in memory next to the orders, so a restart clears both.
 *
 * Only successes are stored: a rejected attempt (shipped order, unknown ID,
 * invalid key) changed nothing, so repeating it can never cause a duplicate
 * cancellation and the call is simply evaluated again.
 */
const completedCancellations = new Map<string, StoredCancellation>();

/**
 * Cancel an order. Only orders in a cancellable status (pending or processing)
 * can be cancelled; the change is kept in memory for the life of the process.
 *
 * Idempotency: when `idempotencyKey` is supplied, the first successful result
 * is stored under that key. Sending the same order with the same key again
 * returns the stored result with `idempotent_replay: true` and changes nothing.
 * Reusing the key for a different order is refused with IDEMPOTENCY_KEY_CONFLICT.
 */
export function cancelOrder(
  rawOrderId: string,
  idempotencyKey?: string,
): ToolResult<CancelOrderResult> {
  const orderId = normaliseOrderId(rawOrderId);
  if (!ORDER_ID_PATTERN.test(orderId)) {
    return invalidOrderId(rawOrderId);
  }

  // Validate and normalise the optional idempotency key before touching state.
  let key: string | undefined;
  if (idempotencyKey !== undefined) {
    if (typeof idempotencyKey !== "string") {
      return fail(
        "INVALID_INPUT",
        "idempotency_key must be a string.",
        `Pass a non-empty idempotency_key of at most ${IDEMPOTENCY_KEY_MAX_LENGTH} characters, or omit it.`,
      );
    }
    key = idempotencyKey.trim();
    if (key.length === 0 || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
      const received =
        key.length === 0 ? "an empty value" : `${key.length} characters`;
      return fail(
        "INVALID_INPUT",
        `idempotency_key must be ${1}-${IDEMPOTENCY_KEY_MAX_LENGTH} non-whitespace characters; received ${received}.`,
        `Pass a non-empty idempotency_key of at most ${IDEMPOTENCY_KEY_MAX_LENGTH} characters, or omit idempotency_key to cancel without idempotency protection.`,
      );
    }
  }

  // A known key either replays the original success or is refused as a conflict.
  if (key !== undefined) {
    const previous = completedCancellations.get(key);
    if (previous !== undefined) {
      if (previous.order_id !== orderId) {
        return fail(
          "IDEMPOTENCY_KEY_CONFLICT",
          `Idempotency key ${JSON.stringify(preview(key))} was already used to cancel order ${previous.order_id}; it cannot be reused for ${orderId}. No change was made.`,
          `Use the same order_id (${previous.order_id}) with this key to retrieve the original result, or use a new idempotency_key to cancel ${orderId}.`,
        );
      }
      return {
        ok: true,
        order_id: previous.result.order_id,
        previous_status: previous.result.previous_status,
        new_status: previous.result.new_status,
        order: copy(previous.result.order),
        idempotent_replay: true,
      };
    }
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
    const next_step =
      order.status === "cancelled"
        ? "Do not retry; tell the user the order is already cancelled."
        : `Do not retry this cancellation. Tell the user the order is already ${order.status} and only ${CANCELLABLE_STATUSES.join(" or ")} orders can be cancelled.`;
    return fail("ORDER_NOT_CANCELLABLE", message, next_step, {
      current_status: order.status,
      cancellable_statuses: CANCELLABLE_STATUSES,
    });
  }

  const previousStatus = order.status;
  order.status = "cancelled";

  const result: { ok: true } & CancelOrderResult = {
    ok: true,
    order_id: orderId,
    previous_status: previousStatus,
    new_status: "cancelled",
    order: copy(order),
  };

  if (key !== undefined) {
    completedCancellations.set(key, {
      order_id: orderId,
      // Store our own snapshot so mutating the returned object cannot change it.
      result: {
        ok: true,
        order_id: result.order_id,
        previous_status: result.previous_status,
        new_status: result.new_status,
        order: copy(result.order),
      },
    });
  }

  return result;
}
