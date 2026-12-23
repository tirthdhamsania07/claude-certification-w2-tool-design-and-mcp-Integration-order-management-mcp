/**
 * Domain types and business rules for the sample order system.
 *
 * No MCP code lives here. This file only answers:
 *   1. What does an order look like?
 *   2. Which statuses exist and which of them can still be cancelled?
 *   3. What does a tool error look like?
 */

export const ORDER_STATUSES = [
  "pending",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Order {
  order_id: string;
  customer: string;
  product: string;
  quantity: number;
  status: OrderStatus;
  total: number;
}

/** Order IDs look like ORD-1001: the prefix ORD- followed by exactly four digits. */
export const ORDER_ID_PATTERN = /^ORD-\d{4}$/;

/**
 * Order lifecycle (for documentation and future tools):
 *
 *   pending    -> processing | cancelled
 *   processing -> shipped    | cancelled
 *   shipped    -> delivered
 *   delivered  -> (final)
 *   cancelled  -> (final)
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending: ["processing", "cancelled"],
  processing: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

/**
 * The only statuses from which cancel_order may move an order to "cancelled".
 * Once an order is shipped, delivered or already cancelled it cannot be cancelled.
 */
export const CANCELLABLE_STATUSES = ["pending", "processing"] as const;
export type CancellableStatus = (typeof CANCELLABLE_STATUSES)[number];

/** Bounds for list_orders_by_customer.limit. */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 50;
export const LIMIT_DEFAULT = 10;

/** Minimum number of non-whitespace characters in a customer search. */
export const CUSTOMER_MIN_LENGTH = 2;

/** Bounds for cancel_order.idempotency_key (after trimming). */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 200;

/** Machine-readable error codes returned in { ok: false, error: { code, ... } }. */
export type ErrorCode =
  | "INVALID_INPUT"
  | "INVALID_ORDER_ID"
  | "ORDER_NOT_FOUND"
  | "INVALID_CUSTOMER"
  | "INVALID_LIMIT"
  | "ORDER_NOT_CANCELLABLE"
  | "IDEMPOTENCY_KEY_CONFLICT"
  | "INTERNAL_ERROR";

/**
 * Every tool failure uses this one shape, whether the failure came from schema
 * validation, a business rule or an unexpected exception:
 *
 *   code        machine-readable identifier
 *   message     what went wrong, safe to show to the user
 *   next_step   what the model should do now
 *   retryable   true only when retrying the same call could reasonably succeed
 */
export interface ToolError {
  code: ErrorCode;
  message: string;
  next_step: string;
  retryable: boolean;
  /** Present on ORDER_NOT_CANCELLABLE: the order's current status. */
  current_status?: OrderStatus;
  /** Present on ORDER_NOT_CANCELLABLE: the statuses an order can be cancelled from. */
  cancellable_statuses?: readonly CancellableStatus[];
}

/**
 * Every service function returns this envelope.
 * Success: { ok: true, ...data }
 * Failure: { ok: false, error: ToolError }
 */
export type ToolResult<T extends object> =
  | ({ ok: true } & T)
  | { ok: false; error: ToolError };
