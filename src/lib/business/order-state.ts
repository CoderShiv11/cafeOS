import type { OrderStatus } from "@/types/database";

export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ["ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["PREPARING", "SERVED", "CANCELLED"],
  PREPARING: ["READY", "SERVED", "CANCELLED"],
  READY: ["SERVED"],
  SERVED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const TERMINAL_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "SERVED",
  "REJECTED",
  "CANCELLED",
]);

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; description: string; badgeClass: string }
> = {
  NEW: {
    label: "New Order",
    description: "Waiting for cafe confirmation",
    badgeClass: "bg-amber-100 text-amber-900 border-amber-300",
  },
  ACCEPTED: {
    label: "Accepted",
    description: "Order confirmed by the cafe",
    badgeClass: "bg-sky-100 text-sky-900 border-sky-300",
  },
  PREPARING: {
    label: "Preparing",
    description: "Your order is being freshly prepared",
    badgeClass: "bg-indigo-100 text-indigo-900 border-indigo-300",
  },
  READY: {
    label: "Ready",
    description: "Order is ready to be served",
    badgeClass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  },
  SERVED: {
    label: "Done",
    description: "Order completed and served. Enjoy!",
    badgeClass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  },
  REJECTED: {
    label: "Rejected",
    description: "Cafe could not accept this order",
    badgeClass: "bg-rose-100 text-rose-900 border-rose-300",
  },
  CANCELLED: {
    label: "Cancelled",
    description: "This order was cancelled",
    badgeClass: "bg-rose-100 text-rose-900 border-rose-300",
  },
};
