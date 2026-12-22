import type { Order } from "../types/order.js";

/**
 * In-memory sample "database".
 *
 * The array is mutable on purpose: cancel_order changes an order's status in
 * place, so later get_order / list_orders_by_customer calls (from the same
 * server process) see the new status. Restarting the server resets the data.
 */
export const orders: Order[] = [
  { order_id: "ORD-1001", customer: "Rahul", product: "Laptop", quantity: 1, status: "shipped", total: 55000 },
  { order_id: "ORD-1002", customer: "Amit", product: "Mobile", quantity: 1, status: "pending", total: 18000 },
  { order_id: "ORD-1003", customer: "Priya", product: "Headphones", quantity: 2, status: "delivered", total: 6000 },
  { order_id: "ORD-1004", customer: "Neha", product: "Monitor", quantity: 1, status: "processing", total: 12000 },
  { order_id: "ORD-1005", customer: "Raj", product: "Keyboard", quantity: 1, status: "pending", total: 2500 },
  { order_id: "ORD-1006", customer: "Sneha", product: "Tablet", quantity: 1, status: "shipped", total: 32000 },
  { order_id: "ORD-1007", customer: "Vikram", product: "Printer", quantity: 1, status: "pending", total: 9500 },
  { order_id: "ORD-1008", customer: "Anjali", product: "Mouse", quantity: 2, status: "cancelled", total: 1200 },
];
